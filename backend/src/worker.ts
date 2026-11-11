import { loadConfig } from "./config.js";
import { assertRlsEnforced, createPool, createTxRunner } from "./db/pool.js";
import { createLogger } from "./logger.js";
import {
  createDeadLetterService,
  createJobRuntime,
  createMaintenance,
  createOutbox,
  outboxHandlers,
  pgDeadLetterRepo,
  pgMaintenanceRepo,
  pgOutboxRepo,
  webhookHandlers,
} from "./jobs/index.js";
import { createPgBossQueue } from "./jobs/pg-boss-queue.js";
import { createStockOps, pgInventoryRepo } from "./modules/inventory/index.js";
import { pgPrivacyRepo, retentionTargets } from "./modules/privacy/index.js";
import { keyRingFromConfig } from "./secrets/index.js";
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

const aiBlocked = (): boolean => config.AI_DISABLED_SCOPES.includes("all") || config.AI_DISABLED_SCOPES.includes("shops");

const runtime = createJobRuntime({
  tx,
  queue: createPgBossQueue({ connectionString: config.WORKER_DATABASE_URL, logger }),
  outbox,
  inbox,
  outboxHandlers,
  webhookHandlers,
  maintenance: createMaintenance({ tx, repo: pgMaintenanceRepo, stock: createStockOps(pgInventoryRepo), inbox, outbox, deadLetters, keyRing, retention: { repo: pgPrivacyRepo, targets: retentionTargets } }),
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
    .catch((err: unknown) => logger.error({ err: err instanceof Error ? err.message : String(err) }, "error while stopping"))
    .finally(() => void pool.end().finally(() => process.exit(0)));
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
