import { loadConfig } from "./config.js";
import { assertRlsEnforced, createPool, createTxRunner } from "./db/pool.js";
import { createLogger } from "./logger.js";
import {
  createDeadLetterService,
  createJobRuntime,
  createMaintenance,
  createOutbox,
  createOutboxHandlerRegistry,
  pgDeadLetterRepo,
  pgMaintenanceRepo,
  pgOutboxRepo,
  createWebhookHandlerRegistry,
} from "./jobs/index.js";
import { createPgBossQueue } from "./jobs/pg-boss-queue.js";
import { createStockOps, pgInventoryRepo } from "./modules/inventory/index.js";
import { pgConversationsRepo } from "./modules/conversations/index.js";
import { createInboundService } from "./modules/conversations/inbound.js";
import { pgCustomersRepo } from "./modules/customers/index.js";
import {
  WHATSAPP_PROVIDER_KEY,
  WHATSAPP_SEND_EVENT,
  createWhatsAppHandler,
  createWhatsAppSendHandler,
  pgSendRepo,
} from "./modules/whatsapp/index.js";
import { DEFAULT_POLICIES, MemoryRateLimitStore, RateLimiter } from "./ratelimit/index.js";
import { pgPrivacyRepo, retentionTargets } from "./modules/privacy/index.js";
import { keyRingFromConfig, pgCredentialStore } from "./secrets/index.js";
import { metaFromConfig } from "./modules/whatsapp-connection/index.js";
import { createWebhookInbox, pgWebhookInboxRepo } from "./webhooks/index.js";

/**
 * The worker: the second service of the same code (docs/03 section 11). It runs the dispatcher, the job queue workers and the cron
 * schedules. It serves no HTTP. Start command: `pnpm --filter @chatdukan/backend start:worker`.
 */
const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);

if (!config.WORKER_DATABASE_URL) {
  logger.fatal("WORKER_DATABASE_URL is not set: the worker cannot start");
  process.exit(1);
}

const pool = createPool(config.WORKER_DATABASE_URL);
const role = await assertRlsEnforced(pool);
logger.info({ role }, "worker database role checked");

const keyRing = keyRingFromConfig(config);
const tx = createTxRunner(pool);
const outbox = createOutbox({ tx, repo: pgOutboxRepo });
const inbox = createWebhookInbox({ tx, repo: pgWebhookInboxRepo });
const deadLetters = createDeadLetterService({ tx, repo: pgDeadLetterRepo });

// The one door for incoming customer messages (phase 19A), with the worker's own counters (in memory, per process, like the API's).
const inbound = createInboundService({
  tx,
  conversations: pgConversationsRepo,
  customers: pgCustomersRepo,
  limiter: new RateLimiter(new MemoryRateLimitStore(), {
    onStoreError: (err, policy) =>
      logger.warn({ err, policy: policy.name }, "rate limit store failed"),
  }),
  policies: { soft: DEFAULT_POLICIES.customerInbound, hard: DEFAULT_POLICIES.customerInboundHard },
});
// Same keys as the provider registry of the API (modules/whatsapp, brief item 201 and following): a provider and its handler come together.
const webhookHandlers = createWebhookHandlerRegistry([
  {
    providerKey: WHATSAPP_PROVIDER_KEY,
    handler: createWhatsAppHandler({ inbound, statuses: pgSendRepo }),
  },
]);

// Sending replies on WhatsApp (phase 22C) needs the Meta app settings AND the secrets keys. Without them no sender is registered: queued
// replies stay pending in the outbox (they are not lost) and the worker says so once at start.
const meta = metaFromConfig(config, process.env);
if (!meta || !keyRing)
  logger.warn(
    "WhatsApp sending is off: Meta app settings or secrets keys are missing; queued WhatsApp replies wait",
  );
const outboxHandlers = createOutboxHandlerRegistry(
  meta && keyRing
    ? [
        {
          eventType: WHATSAPP_SEND_EVENT,
          retry: { maxAttempts: 5, baseSeconds: 15, capSeconds: 600 },
          handler: createWhatsAppSendHandler({
            repo: pgSendRepo,
            graph: meta.graph,
            credentials: pgCredentialStore(tx, keyRing),
          }),
        },
      ]
    : [],
);

const aiBlocked = (): boolean =>
  config.AI_DISABLED_SCOPES.includes("all") || config.AI_DISABLED_SCOPES.includes("shops");

const runtime = createJobRuntime({
  tx,
  queue: createPgBossQueue({ connectionString: config.WORKER_DATABASE_URL, logger }),
  outbox,
  inbox,
  outboxHandlers,
  webhookHandlers,
  maintenance: createMaintenance({
    tx,
    repo: pgMaintenanceRepo,
    stock: createStockOps(pgInventoryRepo),
    inbox,
    outbox,
    deadLetters,
    keyRing,
    retention: { repo: pgPrivacyRepo, targets: retentionTargets },
  }),
  logger,
  aiBlocked,
  dispatcher: { idleMs: config.WORKER_DISPATCH_INTERVAL_MS },
});

await runtime.start();

let stopping = false;
function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "worker shutting down");
  // Railway sends SIGTERM and waits a short time: give running jobs 25 seconds, then leave. Rows that did not finish keep their lease and run again.
  void runtime
    .stop({ timeoutMs: 25_000 })
    .catch((err: unknown) =>
      logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        "error while stopping",
      ),
    )
    .finally(() => void pool.end().finally(() => process.exit(0)));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
