import { createCustomerChatService } from "./modules/ai/setup/customer-chat.js";
import { createEmailAddressService } from "./modules/email/address.js";
import { createMetaConnectionService } from "./modules/meta-chat/connection.js";
import { createSmsSettingsService } from "./modules/sms/settings.js";
import { createBillingService } from "./modules/billing/service.js";
import { createSupportAccessService } from "./modules/support-access/service.js";
import { createAdminHealthService } from "./modules/platform-admin/health.js";
import { createAdminJobsService } from "./modules/platform-admin/jobs.js";
import { createAdminShopsService } from "./modules/platform-admin/shops.js";
import { createAdminAiSetupService } from "./modules/platform-admin/ai-setup.js";
import { createAdminAiService } from "./modules/platform-admin/ai-controls.js";
import { createBillingWebhookService } from "./modules/billing/webhook.js";
import { createPaddleProvider } from "./modules/billing/paddle.js";
import { createBillingManualService } from "./modules/billing/manual.js";
import { createBillingCheckoutService } from "./modules/billing/checkout.js";
import { createEmailProvider } from "./modules/email/inbound.js";
import { createApp, setDefaultApp, isServerless } from "./app.js";
import { startErrorReporting } from "./observability/start.js";
import { createChannelGate } from "./modules/feature-flags/channel-gate.js";
import { createFeatureFlagsService } from "./modules/feature-flags/service.js";
import { createFlagsAdminRepo, createFlagsAdminService } from "./modules/feature-flags/admin.js";
import { loadConfig } from "./config.js";
import { pgAuditStore } from "./audit/store.js";
import { assertRlsEnforced, createPool, createTxRunner } from "./db/pool.js";
import { pgIdentityStore } from "./identity/store.js";
import { createLogger } from "./logger.js";
import { createPrivacyService, pgCustomerDirectory, pgPrivacyRepo, privacyHandlers } from "./modules/privacy/index.js";
import { createOnboardingService, pgOnboardingRepo } from "./modules/onboarding/index.js";
import { createInventoryService, createStockOps, pgInventoryRepo } from "./modules/inventory/index.js";
import { createCustomersService, pgCustomersRepo } from "./modules/customers/index.js";
import { createOutbox, pgOutboxRepo } from "./jobs/outbox.js";
import { createPromptsService, evalTaskFor, pgPromptsRepo } from "./modules/ai/prompts/index.js";
import { aiTurnOnStoredMessage, composeAfterStore } from "./modules/ai/pipeline/index.js";
import { createLimitsService, pgLimitsRepo } from "./modules/ai/limits/index.js";
import { createPlatformAdminRepo, createPlatformAdminService } from "./modules/platform-admin/index.js";
import { createAccountDeletionRepo, createAccountDeletionService } from "./modules/account-deletion/index.js";
import { createOrderAcceptanceService, createOrdersService, pgOrdersRepo } from "./modules/orders/index.js";
import { courierRegistry } from "./couriers/registry.js";
import { pgLogisticsRepo } from "./logistics/repo.js";
import { createLogisticsService } from "./logistics/service.js";
import { pgCourierApiRepo } from "./modules/courier-booking/api-repo.js";
import { createCourierApiService } from "./modules/courier-booking/api.js";
import { createLogisticsAdviceService } from "./modules/ai/runtime/logistics-api.js";
import { shopCurrencyReader } from "./routes/courier.js";
import { createDeliveriesService, pgDeliveriesRepo } from "./modules/deliveries/index.js";
import { createCashflowApiService } from "./modules/cashflow/api-keys.js";
import { createCashflowService } from "./modules/cashflow/service.js";
import { createRefundsService, pgRefundsRepo } from "./modules/refunds/index.js";
import { createRecommendationsService, pgRecommendationsRepo } from "./modules/ai/recommendations/index.js";
import { createFollowupsService, pgFollowupsRepo } from "./modules/ai/followups/index.js";
import { createNotesService, pgNotesRepo } from "./modules/ai/notes/index.js";
import { createSetupService, pgSetupRepo } from "./modules/ai/setup/index.js";
import { createReturnsService, pgReturnsRepo } from "./modules/returns/index.js";
import { createPaymentGatewayService, createPaymentsService, credentialStoreGatewayCredentials, gatewayWebhookSecrets, paymentGateways, pgPaymentsRepo, registerGatewayWebhooks } from "./modules/payments/index.js";
import { createAssistantService, pgAssistantApiRepo } from "./modules/ai/assistant/index.js";
import { createMemoryService, pgMemoryRepo } from "./modules/ai/memory/index.js";
import { createProposalsService } from "./modules/ai/proposals/api-service.js";
import { pgPriceContextPort } from "./modules/ai/proposals/price-context.js";
import { pgProposalApiRepo } from "./modules/ai/proposals/api-repo.js";
import { toolRegistry } from "./modules/ai/tools/registry.js";
import { createWhatsAppTemplatesService, pgTemplatesRepo } from "./modules/whatsapp-templates/index.js";
import { createConversationsService, pgConversationsRepo } from "./modules/conversations/index.js";
import { courierWebhookSecrets, registerCourierWebhooks } from "./couriers/webhook-provider.js";
import { createWebhookIngestService, envWebhookSecrets, pgWebhookInboxRepo, webhookProviders } from "./webhooks/index.js";
import { createCatalogPageService, createPublicCatalogService, pgCatalogPageRepo, pgPublicCatalogRepo } from "./modules/public-catalog/index.js";
import { createPublicWebChatService, createWebChatPageService, pgWebChatRepo } from "./modules/web-chat/index.js";
import { createInboundService } from "./modules/conversations/inbound.js";
import { createNotificationsService, notifyOnStoredMessage, pgNotificationsRepo } from "./modules/notifications/index.js";
import { DEFAULT_POLICIES, MemoryRateLimitStore, RateLimiter } from "./ratelimit/index.js";
import { createCatalogImportService, createCatalogRegistryService, createCatalogService, pgCatalogRegistryRepo, pgCatalogRepo, pgImportBatchRepo } from "./modules/catalog/index.js";
import { createSettingsService, pgSettingsRepo } from "./modules/settings/index.js";
import { keyRingFromConfig, pgCredentialStore } from "./secrets/index.js";
import { createWhatsAppProvider } from "./modules/whatsapp/index.js";
import { createMetaProvider } from "./modules/meta-chat/provider.js";
import { createTelegramClient, createTelegramConnectionService, createTelegramProvider, pgTelegramConnectionRepo, telegramWebhookSecrets } from "./modules/telegram/index.js";
import { createShopifyClient, createShopifyConnectionService, createShopifyProvider, pgShopifyConnectionRepo, shopifyWebhookSecrets } from "./modules/shopify/index.js";
import { createWooCommerceProvider, woocommerceWebhookSecrets } from "./modules/woocommerce/provider.js";
import { createWooCommerceClient } from "./modules/woocommerce/client.js";
import { createGoogleClient } from "./modules/google-sheets/client.js";
import { createGoogleSheetsConnectionService } from "./modules/google-sheets/connection.js";
import { createWooCommerceConnectionService } from "./modules/woocommerce/connection.js";
import { safeGet } from "./modules/woocommerce/safe-http.js";
import { createWhatsAppConnectionService, metaFromConfig, pgConnectionRepo } from "./modules/whatsapp-connection/index.js";
import { createMediaLinkService, createMediaStorage, pgMediaRepo } from "./modules/media/index.js";

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const errorReporter = startErrorReporting(config, logger);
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
// WhatsApp (phase 22A): the provider joins the webhook registry here, with the verify token of this deployment.
// Phase 234: our Paddle webhook secret (several, comma separated, while changing it). Without it the route answers 404.
const paddleSecrets = (config.WEBHOOK_SECRET_PADDLE ?? "").split(",").map((v) => v.trim()).filter((v) => v.length >= 16);
// The one place that says which provider sells our subscriptions. Another provider: build it here instead.
const paddle = paddleSecrets.length > 0 || config.PADDLE_API_KEY
  ? createPaddleProvider(paddleSecrets, config.PADDLE_API_KEY ? { apiKey: config.PADDLE_API_KEY, environment: config.PADDLE_ENVIRONMENT ?? "sandbox" } : undefined)
  : null;
webhookProviders.register(createWhatsAppProvider({ verifyToken: config.WHATSAPP_VERIFY_TOKEN }));
// Phase 167: Telegram (a shop's own bot). Its requests are refused unless a connected account has stored credentials.
webhookProviders.register(createTelegramProvider());
// Phase 221: Messenger and Instagram. Refused until their app secrets are set.
for (const channel of ["messenger", "instagram"] as const) webhookProviders.register(createMetaProvider(channel, { verifyToken: config.META_VERIFY_TOKEN }));
// Phase 208: inbound email (docs/20). Refuses everything until WEBHOOK_SECRET_EMAIL is set.
if (config.EMAIL_INBOUND_DOMAIN) webhookProviders.register(createEmailProvider(config.EMAIL_INBOUND_DOMAIN));
if (!process.env["WEBHOOK_SECRET_WHATSAPP"]) logger.warn("WEBHOOK_SECRET_WHATSAPP is not set: every WhatsApp event is refused");
// Phase 185: Shopify. Events are refused until SHOPIFY_CLIENT_SECRET is set.
webhookProviders.register(createShopifyProvider());
webhookProviders.register(createWooCommerceProvider());
const shopifyApp = config.SHOPIFY_CLIENT_ID && config.SHOPIFY_CLIENT_SECRET ? { clientId: config.SHOPIFY_CLIENT_ID, clientSecret: config.SHOPIFY_CLIENT_SECRET } : null;
// Payment gateways (phase 108): the webhook provider of every registered gateway joins the same registry. No gateway is registered yet (the first adapter adds itself to `paymentGateways`).
registerGatewayWebhooks(paymentGateways, webhookProviders);
// Phase 173: every courier adapter that can receive webhooks joins it too. No courier is registered yet.
registerCourierWebhooks(courierRegistry, webhookProviders);
if (!config.WHATSAPP_VERIFY_TOKEN) logger.warn("WHATSAPP_VERIFY_TOKEN is not set: Meta cannot verify the WhatsApp webhook address");
if (!config.WEB_CHAT_TOKEN_SECRET) logger.warn("WEB_CHAT_TOKEN_SECRET is not set: the website chat widget answers 503");

// WhatsApp connection (phase 22B): on only when the Meta app settings, the app secret and the secrets keys are all there.
const meta = metaFromConfig(config, process.env);
const whatsappSignup = meta?.signup ?? null;
const whatsappGraph = meta?.graph ?? null;
if (!whatsappSignup) logger.warn("Meta app settings are incomplete: connecting a WhatsApp number is off");

// Customers' files (phase 22F-2): short links need the Supabase URL and the service-role key. Without them the link route answers 503.
const mediaStorage = config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY ? createMediaStorage({ url: config.SUPABASE_URL, serviceKey: config.SUPABASE_SERVICE_ROLE_KEY }) : null;
if (!mediaStorage) logger.warn("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set: links to customers' files are off");

const app = createApp(
  config,
  logger,
  pool
    ? (() => {
        const tx = createTxRunner(pool);
        const featureFlags = createFeatureFlagsService({ tx });
        const channelGate = createChannelGate({ tx, flags: featureFlags });
        const gatewayCredentials = keyRing ? credentialStoreGatewayCredentials({ tx, store: pgCredentialStore(tx, keyRing) }) : null;
        const inboundOutbox = createOutbox({ tx, repo: pgOutboxRepo });
        const inbound = createInboundService({
          tx,
          conversations: pgConversationsRepo,
          customers: pgCustomersRepo,
          limiter: serviceLimiter,
          policies: { soft: DEFAULT_POLICIES.customerInbound, hard: DEFAULT_POLICIES.customerInboundHard },
          // Phase 23-1: a stored customer message also writes its notification event, in the same transaction.
          // Phase 28B-2: and the event that asks for the AI reply when the AI may answer. The handler runs in the worker only.
          afterStore: composeAfterStore(notifyOnStoredMessage(inboundOutbox), aiTurnOnStoredMessage(inboundOutbox)),
        });
        return {
          errorReporter,
          channelGate,
          featureFlags,
          flagsAdminService: createFlagsAdminService({ repo: createFlagsAdminRepo(tx), flags: featureFlags }),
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
                  gate: channelGate,
                }),
              }
            : {}),
          identityStore: pgIdentityStore(tx),
          notificationsService: createNotificationsService({ tx, repo: pgNotificationsRepo }),
          // Phase 25C: prompts of a shop. Sending a draft to evaluation writes the evaluation event in the same transaction.
          promptsService: createPromptsService({ tx, repo: pgPromptsRepo, outbox: createOutbox({ tx, repo: pgOutboxRepo }), hasEvalSet: (task) => evalTaskFor(task) !== undefined }),
          // Phase 33-1: budgets, the shop kill switch and AI usage of a shop.
          limitsService: createLimitsService({ tx, repo: pgLimitsRepo }),
          // Phase 97: reports and hand-entered costs of the Company AI for staff (database checks the admin role).
          platformAdminService: createPlatformAdminService({ repo: createPlatformAdminRepo(tx) }),
          // Phase 160: account deletion of the signed-in person (migration 61 functions).
          accountDeletionService: createAccountDeletionService({ repo: createAccountDeletionRepo(tx) }),
          // Phase 33B-2: the threads of the merchant assistant. Sending a message writes the event that starts a run in the same transaction.
          assistantService: createAssistantService({ tx, repo: pgAssistantApiRepo, outbox: createOutbox({ tx, repo: pgOutboxRepo }), billingEnforced: config.BILLING_ENFORCED === "true" }),
          memoryService: createMemoryService({ tx, repo: pgMemoryRepo }),
          // Phase 102: the merchant path of orders. Acceptance holds stock and writes the order events in the same transaction.
          ordersService: createOrdersService({ tx, repo: pgOrdersRepo }),
          orderAcceptanceService: createOrderAcceptanceService({ tx, repo: pgOrdersRepo, stock: createStockOps(pgInventoryRepo), outbox: inboundOutbox }),
          // Phase 106: the merchant path of payments (open, read, confirm or reject a proof, cancel). Customer proofs come through the worker later.
          paymentsService: createPaymentsService({ tx, repo: pgPaymentsRepo }),
          // Phase 114: the merchant path of refunds and returns. The AI opens requests through the backend only, never through these routes.
          refundsService: createRefundsService({ tx, repo: pgRefundsRepo }),
          cashflowService: createCashflowService({ tx }),
          cashflowApiService: createCashflowApiService({ tx }),
          // Phase 124: a person dismisses a refund recommendation of the AI or turns it into a refund request (made by the refund service, in the person's name).
          // Phase 125: a person with ai.manage switches the merchant assistant on or off and grants it tools from a fixed catalog.
          assistantSetupService: createSetupService({ tx, repo: pgSetupRepo }),
          customerChatService: createCustomerChatService({ tx }),
          // Phase 136: a person reads the internal notes of the assistant on a conversation (conversations.read).
          notesService: createNotesService({ tx, repo: pgNotesRepo }),
          // Phase 143: a person reads the follow-up tasks of a conversation (conversations.read) and finishes one (messages.send).
          followupsService: createFollowupsService({ tx, repo: pgFollowupsRepo }),
          recommendationsService: createRecommendationsService({ tx, repo: pgRecommendationsRepo, refunds: createRefundsService({ tx, repo: pgRefundsRepo }) }),
          returnsService: createReturnsService({ tx, repo: pgReturnsRepo }),
          // Phase 118: the merchant and rider path of deliveries. A courier may be named only when its adapter is registered (none is yet, so only own rider deliveries open).
          courierService: createCourierApiService({ tx, repo: pgCourierApiRepo, outbox: inboundOutbox, courierKnown: (key) => courierRegistry.get(key) !== undefined }),
          logisticsAdviceService: createLogisticsAdviceService({ tx, outbox: inboundOutbox }),
          courierPolicy: { logistics: createLogisticsService({ tx, repo: pgLogisticsRepo, adapters: courierRegistry }), currencyOf: shopCurrencyReader(tx) },
          deliveriesService: createDeliveriesService({ tx, repo: pgDeliveriesRepo, outbox: inboundOutbox, courierKnown: (key) => courierRegistry.get(key) !== undefined }),
          // (the credentials of the merchant's own gateway accounts, read by the server only)
          // Phase 107 and 108: the gateway framework. The merchant's own credentials come from the encrypted credential store; without the secrets keys nothing is connected.
          paymentGatewayService: createPaymentGatewayService({ tx, repo: pgPaymentsRepo, registry: paymentGateways, credentials: gatewayCredentials ?? { load: async () => null } }),
          // Phase 33C-3a: the actions the AI asked for and a person approves, rejects or cancels. Running an approved one is 33C-3b.
          proposalsService: createProposalsService({ tx, repo: pgProposalApiRepo, registry: toolRegistry, outbox: createOutbox({ tx, repo: pgOutboxRepo }), lookups: pgPriceContextPort }),
          auditStore: pgAuditStore(tx),
          onboardingService: createOnboardingService({ tx, repo: pgOnboardingRepo, privacyRepo: pgPrivacyRepo, settingsRepo: pgSettingsRepo }),
          settingsService: createSettingsService({ tx, repo: pgSettingsRepo }),
          catalogService: createCatalogService({ tx, repo: pgCatalogRepo, registry: pgCatalogRegistryRepo }),
          catalogRegistryService: createCatalogRegistryService({ tx, registry: pgCatalogRegistryRepo }),
          catalogImportService: createCatalogImportService({ tx, repo: pgCatalogRepo, registry: pgCatalogRegistryRepo, batches: pgImportBatchRepo }),
          inventoryService: createInventoryService({ tx, repo: pgInventoryRepo }),
          customersService: createCustomersService({ tx, repo: pgCustomersRepo }),
          // Replies on WhatsApp are written to the outbox in the same transaction and sent by the worker (phase 22C).
          conversationsService: createConversationsService({ tx, repo: pgConversationsRepo, outbox: createOutbox({ tx, repo: pgOutboxRepo }), templates: pgTemplatesRepo, billingEnforced: config.BILLING_ENFORCED === "true" }),
          ...(mediaStorage ? { mediaLinkService: createMediaLinkService({ tx, repo: pgMediaRepo, storage: mediaStorage }) } : {}),
          publicCatalogService: createPublicCatalogService({ tx, repo: pgPublicCatalogRepo }),
          catalogPageService: createCatalogPageService({ tx, repo: pgCatalogPageRepo }),
          whatsappTemplatesService: createWhatsAppTemplatesService({
            tx,
            repo: pgTemplatesRepo,
            accounts: pgConnectionRepo,
            graph: whatsappGraph,
            credentials: keyRing ? pgCredentialStore(tx, keyRing) : null,
          }),
          // Phase 167: connect, look at and disconnect a shop's own Telegram bot.
          telegramConnectionService: createTelegramConnectionService({ tx, repo: pgTelegramConnectionRepo, client: createTelegramClient(), credentials: keyRing ? pgCredentialStore(tx, keyRing) : null, publicApiUrl: config.PUBLIC_API_URL ?? null }),
          googleSheetsConnectionService: createGoogleSheetsConnectionService({ tx, client: createGoogleClient(), outbox: createOutbox({ tx, repo: pgOutboxRepo }), credentials: keyRing ? pgCredentialStore(tx, keyRing) : null, app: config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET ? { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET } : null, webOrigin: config.WEB_ORIGIN }),
          smsSettingsService: createSmsSettingsService({ tx }),
          adminAiService: createAdminAiService({ tx }),
          adminAiSetupService: createAdminAiSetupService({ tx }),
          adminShopsService: createAdminShopsService({ tx }),
          adminHealthService: createAdminHealthService({ tx }),
          adminJobsService: createAdminJobsService({ tx }),
          supportAccessService: createSupportAccessService({ tx }),
          billingService: createBillingService({ tx, enforced: config.BILLING_ENFORCED === "true" }),
          billingWebhookService: createBillingWebhookService({ tx, providers: paddle ? [paddle] : [], logger }),
          billingCheckoutService: createBillingCheckoutService({ tx, provider: paddle }),
          billingManualService: createBillingManualService({ tx, instructions: config.BILLING_MANUAL_INSTRUCTIONS ?? null }),
          metaConnectionService: createMetaConnectionService({ tx, credentials: keyRing ? pgCredentialStore(tx, keyRing) : null, version: config.META_GRAPH_VERSION ?? null }),
          emailAddressService: createEmailAddressService({ tx, domain: config.EMAIL_INBOUND_DOMAIN ?? null }),
          woocommerceConnectionService: createWooCommerceConnectionService({ tx, client: createWooCommerceClient(safeGet), outbox: createOutbox({ tx, repo: pgOutboxRepo }), credentials: keyRing ? pgCredentialStore(tx, keyRing) : null }),
          shopifyConnectionService: createShopifyConnectionService({ tx, repo: pgShopifyConnectionRepo, accounts: pgWebhookInboxRepo, client: createShopifyClient(), outbox: createOutbox({ tx, repo: pgOutboxRepo }), credentials: keyRing ? pgCredentialStore(tx, keyRing) : null, app: shopifyApp, webOrigin: config.WEB_ORIGIN }),
          whatsappConnectionService: createWhatsAppConnectionService({
            tx,
            repo: pgConnectionRepo,
            graph: whatsappGraph,
            credentials: keyRing ? pgCredentialStore(tx, keyRing) : null,
            signup: whatsappSignup,
          }),
          webhookIngestService: createWebhookIngestService({ tx, repo: pgWebhookInboxRepo, registry: webhookProviders, secrets: woocommerceWebhookSecrets(shopifyWebhookSecrets(courierWebhookSecrets(telegramWebhookSecrets(gatewayWebhookSecrets(envWebhookSecrets(process.env), paymentGateways, gatewayCredentials), keyRing ? pgCredentialStore(tx, keyRing) : null), courierRegistry, keyRing ? pgCredentialStore(tx, keyRing) : null), shopifyApp?.clientSecret ?? null), keyRing ? pgCredentialStore(tx, keyRing) : null), logger }),
          privacyService: createPrivacyService({ tx, repo: pgPrivacyRepo, handlers: privacyHandlers, customers: pgCustomerDirectory }),
        };
      })()
    : {},
);

if (config.NODE_ENV === "production" && config.TRUST_PROXY_HOPS === 0) {
  logger.warn("TRUST_PROXY_HOPS is 0 in production: behind a proxy every client looks the same to the per-IP limits");
}

let server: ReturnType<typeof app.listen> | undefined;
if (!isServerless) {
  server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT }, "api listening");
  });

  // Slow-connection abuse (docs/03 section 7). Values are starting points; the keep-alive time must be longer
  // than the proxy's idle time (verify Railway's value), otherwise the proxy may reuse a closed connection.
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 65_000;
}

function shutdown(signal: string): void {
  logger.info({ signal }, "shutting down");
  const closePool = () => void (pool ? pool.end() : Promise.resolve()).finally(() => process.exit(0));
  if (server) {
    server.close(closePool);
  } else {
    closePool();
  }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

setDefaultApp(app);
export default app;
