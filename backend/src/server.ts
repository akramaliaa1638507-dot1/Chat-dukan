import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { pgAuditStore } from "./audit/store.js";
import { assertRlsEnforced, createPool, createTxRunner } from "./db/pool.js";
import { pgIdentityStore } from "./identity/store.js";
import { createLogger } from "./logger.js";
import { createPrivacyService, pgCustomerDirectory, pgPrivacyRepo, privacyHandlers } from "./modules/privacy/index.js";
import { createOnboardingService, pgOnboardingRepo } from "./modules/onboarding/index.js";
import { createInventoryService, pgInventoryRepo } from "./modules/inventory/index.js";
import { createCustomersService, pgCustomersRepo } from "./modules/customers/index.js";
import { createConversationsService, pgConversationsRepo } from "./modules/conversations/index.js";
import { createWebhookIngestService, envWebhookSecrets, pgWebhookInboxRepo, webhookProviders } from "./webhooks/index.js";
import { createCatalogPageService, createPublicCatalogService, pgCatalogPageRepo, pgPublicCatalogRepo } from "./modules/public-catalog/index.js";
import { createPublicWebChatService, createWebChatPageService, pgWebChatRepo } from "./modules/web-chat/index.js";
import { createInboundService } from "./modules/conversations/inbound.js";
import { DEFAULT_POLICIES, MemoryRateLimitStore, RateLimiter } from "./ratelimit/index.js";
import { createCatalogImportService, createCatalogRegistryService, createCatalogService, pgCatalogRegistryRepo, pgCatalogRepo, pgImportBatchRepo } from "./modules/catalog/index.js";
import { createSettingsService, pgSettingsRepo } from "./modules/settings/index.js";
import { keyRingFromConfig } from "./secrets/index.js";

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const pool = config.DATABASE_URL ? createPool(config.DATABASE_URL) : null;
if (pool) {
  // Refuse to run as a role that skips row level security (postgres, service_role).
  const role = await assertRlsEnforced(pool);
  logger.info({ role }, "database role checked");
} else {
  logger.warn("DATABASE_URL is not set: profile and shop routes answer 503");
}

// Fail at startup, not at the first secret, when the master keys are wrong. Labels only are logged.
const keyRing = keyRingFromConfig(config);
if (keyRing) logger.info({ keys: keyRing.describe() }, "secrets key ring loaded");
else logger.warn("SECRETS_KEYS is not set: integration secrets cannot be stored");

// One counter store for the HTTP limits and for the limits the services check themselves (incoming customer messages, the per shop cap
// of the website chat), so both count in the same place. In memory per process, like the HTTP limits until a shared store exists.
const rateLimitStore = new MemoryRateLimitStore();
const serviceLimiter = new RateLimiter(rateLimitStore, { onStoreError: (err, policy) => logger.warn({ err, policy: policy.name }, "rate limit store failed") });
if (!config.WEB_CHAT_TOKEN_SECRET) logger.warn("WEB_CHAT_TOKEN_SECRET is not set: the website chat widget answers 503");

const app = createApp(
  config,
  logger,
  pool
    ? (() => {
        const tx = createTxRunner(pool);
        const inbound = createInboundService({
          tx,
          conversations: pgConversationsRepo,
          customers: pgCustomersRepo,
          limiter: serviceLimiter,
          policies: { soft: DEFAULT_POLICIES.customerInbound, hard: DEFAULT_POLICIES.customerInboundHard },
        });
        return {
          rateLimitStore,
          webChatPageService: createWebChatPageService({ tx, repo: pgWebChatRepo }),
          ...(config.WEB_CHAT_TOKEN_SECRET
            ? {
                publicWebChatService: createPublicWebChatService({
                  tx,
                  repo: pgWebChatRepo,
                  conversations: pgConversationsRepo,
                  inbound,
                  limiter: serviceLimiter,
                  shopPolicy: DEFAULT_POLICIES.webChatShop,
                  secret: config.WEB_CHAT_TOKEN_SECRET,
                }),
              }
            : {}),
          identityStore: pgIdentityStore(tx),
          auditStore: pgAuditStore(tx),
          onboardingService: createOnboardingService({ tx, repo: pgOnboardingRepo, privacyRepo: pgPrivacyRepo, settingsRepo: pgSettingsRepo }),
          settingsService: createSettingsService({ tx, repo: pgSettingsRepo }),
          catalogService: createCatalogService({ tx, repo: pgCatalogRepo, registry: pgCatalogRegistryRepo }),
          catalogRegistryService: createCatalogRegistryService({ tx, registry: pgCatalogRegistryRepo }),
          catalogImportService: createCatalogImportService({ tx, repo: pgCatalogRepo, registry: pgCatalogRegistryRepo, batches: pgImportBatchRepo }),
          inventoryService: createInventoryService({ tx, repo: pgInventoryRepo }),
          customersService: createCustomersService({ tx, repo: pgCustomersRepo }),
          conversationsService: createConversationsService({ tx, repo: pgConversationsRepo }),
          publicCatalogService: createPublicCatalogService({ tx, repo: pgPublicCatalogRepo }),
          catalogPageService: createCatalogPageService({ tx, repo: pgCatalogPageRepo }),
          webhookIngestService: createWebhookIngestService({ tx, repo: pgWebhookInboxRepo, registry: webhookProviders, secrets: envWebhookSecrets(process.env), logger }),
          privacyService: createPrivacyService({ tx, repo: pgPrivacyRepo, handlers: privacyHandlers, customers: pgCustomerDirectory }),
        };
      })()
    : {},
);

if (config.NODE_ENV === "production" && config.TRUST_PROXY_HOPS === 0) {
  logger.warn("TRUST_PROXY_HOPS is 0 in production: behind a proxy every client looks the same to the per-IP limits");
}

const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, "api listening");
});

// Slow-connection abuse (docs/03 section 7). Values are starting points; the keep-alive time must be longer
// than the proxy's idle time (verify Railway's value), otherwise the proxy may reuse a closed connection.
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 65_000;

function shutdown(signal: string): void {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    void (pool ? pool.end() : Promise.resolve()).finally(() => process.exit(0));
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
