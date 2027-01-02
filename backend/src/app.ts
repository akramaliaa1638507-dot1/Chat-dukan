import cors from "cors";
import express, { Router } from "express";
import type { Express, RequestHandler } from "express";
import * as helmetModule from "helmet";
import { emailAddressRouter } from "./routes/email-address.js";
import { adminSmsRouter, smsRouter } from "./routes/sms.js";
import { adminBillingRouter, billingRouter } from "./routes/billing.js";
import { adminSupportRouter } from "./routes/admin-support.js";
import { supportAccessRouter } from "./routes/support-access.js";
import { unavailableSupportAccessService, type SupportAccessService } from "./modules/support-access/service.js";
import { clientErrorsRouter } from "./routes/client-errors.js";
import { adminAiSetupRouter } from "./routes/admin-ai-setup.js";
import { unavailableAdminAiSetupService, type AdminAiSetupService } from "./modules/platform-admin/ai-setup.js";
import { adminHealthRouter } from "./routes/admin-health.js";
import { unavailableAdminHealthService, type AdminHealthService } from "./modules/platform-admin/health.js";
import { adminJobsRouter } from "./routes/admin-jobs.js";
import { unavailableAdminJobsService, type AdminJobsService } from "./modules/platform-admin/jobs.js";
import { adminShopsRouter } from "./routes/admin-shops.js";
import { unavailableAdminShopsService, type AdminShopsService } from "./modules/platform-admin/shops.js";
import { adminAiRouter } from "./routes/admin-ai.js";
import { unavailableAdminAiService, type AdminAiService } from "./modules/platform-admin/ai-controls.js";
import { unavailableBillingCheckoutService, type BillingCheckoutService } from "./modules/billing/checkout.js";
import { unavailableBillingManualService, type BillingManualService } from "./modules/billing/manual.js";
import { unavailableBillingService, type BillingService } from "./modules/billing/service.js";
import { metaChatRouter } from "./routes/meta-chat.js";
import { unavailableMetaConnectionService, type MetaConnectionService } from "./modules/meta-chat/connection.js";
import { unavailableSmsSettingsService, type SmsSettingsService } from "./modules/sms/settings.js";
import { unavailableEmailAddressService } from "./modules/email/address.js";
import type { EmailAddressService } from "./modules/email/address.js";
import { createRemoteJWKSet } from "jose";
import type { Logger } from "pino";
import { unavailableAuditStore } from "./audit/store.js";
import type { AuditStore } from "./audit/store.js";
import { createJwksVerifier, rejectAllVerifier } from "./auth/token-verifier.js";
import type { TokenVerifier } from "./auth/token-verifier.js";
import { requireAuth } from "./auth/require-auth.js";
import type { Config } from "./config.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { jsonOnly, noStore } from "./middleware/hardening.js";
import { MemoryRateLimitStore, RateLimiter, createRateLimitHandlers } from "./ratelimit/index.js";
import type { Policies, RateLimitStore } from "./ratelimit/index.js";
import { requestId } from "./middleware/request-id.js";
import type { ErrorReporter } from "./observability/error-reporter.js";
import { requestLog } from "./observability/request-log.js";
import { enforceSecurity, loadSecurity } from "./auth/security.js";
import { loadProfile } from "./identity/middleware.js";
import { unavailableStore } from "./identity/store.js";
import type { IdentityStore } from "./identity/store.js";
import { unavailablePrivacyService } from "./modules/privacy/service.js";
import type { PrivacyService } from "./modules/privacy/service.js";
import { unavailableOnboardingService } from "./modules/onboarding/service.js";
import type { OnboardingService } from "./modules/onboarding/service.js";
import { unavailableSettingsService } from "./modules/settings/service.js";
import type { SettingsService } from "./modules/settings/service.js";
import { auditRouter } from "./routes/audit.js";
import { settingsRouter } from "./routes/settings.js";
import { catalogRouter } from "./routes/catalog.js";
import { productsRouter } from "./routes/products.js";
import { inventoryRouter } from "./routes/inventory.js";
import { unavailableInventoryService } from "./modules/inventory/service.js";
import { customersRouter } from "./routes/customers.js";
import { conversationsRouter } from "./routes/conversations.js";
import { messageMediaRouter } from "./routes/message-media.js";
import { unavailableMediaLinkService } from "./modules/media/link.js";
import type { MediaLinkService } from "./modules/media/link.js";
import { unavailableCustomersService } from "./modules/customers/service.js";
import type { CustomersService } from "./modules/customers/service.js";
import { unavailableConversationsService } from "./modules/conversations/service.js";
import type { ConversationsService } from "./modules/conversations/service.js";
import type { InventoryService } from "./modules/inventory/service.js";
import { unavailableCatalogImportService } from "./modules/catalog/import-service.js";
import type { CatalogImportService } from "./modules/catalog/import-service.js";
import { unavailableCatalogRegistryService, unavailableCatalogService } from "./modules/catalog/service.js";
import type { CatalogRegistryService, CatalogService } from "./modules/catalog/service.js";
import { catalogPageRouter } from "./routes/catalog-page.js";
import { publicCatalogRouter } from "./routes/public-catalog.js";
import { publicWebChatRouter } from "./routes/public-web-chat.js";
import { webChatRouter } from "./routes/web-chat.js";
import type { ChannelGate } from "./modules/feature-flags/channel-gate.js";
import { whatsAppConnectionRouter } from "./routes/whatsapp-connection.js";
import { telegramConnectionRouter } from "./routes/telegram-connection.js";
import { shopifyConnectionRouter } from "./routes/shopify-connection.js";
import { googleSheetsConnectionRouter } from "./routes/google-sheets-connection.js";
import { unavailableGoogleSheetsConnectionService } from "./modules/google-sheets/connection.js";
import type { GoogleSheetsConnectionService } from "./modules/google-sheets/connection.js";
import { woocommerceConnectionRouter } from "./routes/woocommerce-connection.js";
import { unavailableWooCommerceConnectionService } from "./modules/woocommerce/connection.js";
import type { WooCommerceConnectionService } from "./modules/woocommerce/connection.js";
import { unavailableShopifyConnectionService } from "./modules/shopify/connection.js";
import type { ShopifyConnectionService } from "./modules/shopify/connection.js";
import { unavailableTelegramConnectionService } from "./modules/telegram/connection.js";
import type { TelegramConnectionService } from "./modules/telegram/connection.js";
import { whatsAppTemplatesRouter } from "./routes/whatsapp-templates.js";
import { notificationsRouter } from "./routes/notifications.js";
import { aiPromptsRouter } from "./routes/ai-prompts.js";
import { unavailablePromptsService } from "./modules/ai/prompts/service.js";
import type { PromptsService } from "./modules/ai/prompts/service.js";
import { aiLimitsRouter } from "./routes/ai-limits.js";
import { adminCompanyAiRouter } from "./routes/admin-company-ai.js";
import { adminFeatureFlagsRouter } from "./routes/admin-feature-flags.js";
import { unavailableFlagsAdminService, type FlagsAdminService } from "./modules/feature-flags/admin.js";
import { unavailablePlatformAdminService } from "./modules/platform-admin/index.js";
import { accountDeletionRouter } from "./routes/account-deletion.js";
import { createDeletionWaitGuard, unavailableAccountDeletionService } from "./modules/account-deletion/index.js";
import type { AccountDeletionService } from "./modules/account-deletion/index.js";
import type { PlatformAdminService } from "./modules/platform-admin/index.js";
import { aiAssistantRouter } from "./routes/ai-assistant.js";
import { aiMemoryRouter } from "./routes/ai-memory.js";
import { ordersRouter } from "./routes/orders.js";
import { unavailableOrderAcceptanceService, unavailableOrdersService } from "./modules/orders/index.js";
import type { OrderAcceptanceService, OrdersService } from "./modules/orders/index.js";
import { paymentsRouter } from "./routes/payments.js";
import { deliveriesRouter } from "./routes/deliveries.js";
import { courierRouter } from "./routes/courier.js";
import { aiLogisticsRouter } from "./routes/ai-logistics.js";
import { unavailableLogisticsAdviceService } from "./modules/ai/runtime/logistics-api.js";
import type { LogisticsAdviceService } from "./modules/ai/runtime/logistics-api.js";
import type { CourierPolicyDeps } from "./routes/courier.js";
import { unavailableCourierApiService } from "./modules/courier-booking/api.js";
import type { CourierApiService } from "./modules/courier-booking/api.js";
import { refundsRouter } from "./routes/refunds.js";
import { cashflowRouter } from "./routes/cashflow.js";
import { publicCashflowRouter } from "./routes/public-cashflow.js";
import { unavailableCashflowApiService } from "./modules/cashflow/api-keys.js";
import type { CashflowApiService } from "./modules/cashflow/api-keys.js";
import { unavailableCashflowService } from "./modules/cashflow/service.js";
import type { CashflowService } from "./modules/cashflow/service.js";
import { aiRecommendationsRouter } from "./routes/ai-recommendations.js";
import { aiAssistantSetupRouter } from "./routes/ai-assistant-setup.js";
import { aiCustomerChatRouter } from "./routes/ai-customer-chat.js";
import { unavailableCustomerChatService, type CustomerChatService } from "./modules/ai/setup/customer-chat.js";
import { aiFollowupsRouter } from "./routes/ai-followups.js";
import { unavailableFollowupsService } from "./modules/ai/followups/index.js";
import type { FollowupsService } from "./modules/ai/followups/index.js";
import { aiNotesRouter } from "./routes/ai-notes.js";
import { unavailableNotesService } from "./modules/ai/notes/index.js";
import type { NotesService } from "./modules/ai/notes/index.js";
import { returnsRouter } from "./routes/returns.js";
import { unavailablePaymentGatewayService, unavailablePaymentsService } from "./modules/payments/index.js";
import type { PaymentGatewayService, PaymentsService } from "./modules/payments/index.js";
import { unavailableDeliveriesService } from "./modules/deliveries/index.js";
import type { DeliveriesService } from "./modules/deliveries/index.js";
import { unavailableRefundsService } from "./modules/refunds/index.js";
import { unavailableRecommendationsService } from "./modules/ai/recommendations/index.js";
import type { RecommendationsService } from "./modules/ai/recommendations/index.js";
import { unavailableSetupService } from "./modules/ai/setup/index.js";
import type { SetupService } from "./modules/ai/setup/index.js";
import type { RefundsService } from "./modules/refunds/index.js";
import { unavailableReturnsService } from "./modules/returns/index.js";
import type { ReturnsService } from "./modules/returns/index.js";
import { aiProposalsRouter } from "./routes/ai-proposals.js";
import { unavailableProposalsService } from "./modules/ai/proposals/api-service.js";
import type { ProposalsService } from "./modules/ai/proposals/api-service.js";
import { unavailableMemoryService } from "./modules/ai/memory/service.js";
import type { MemoryService } from "./modules/ai/memory/service.js";
import { unavailableLimitsService } from "./modules/ai/limits/service.js";
import type { LimitsService } from "./modules/ai/limits/service.js";
import { unavailableAssistantService } from "./modules/ai/assistant/service.js";
import type { AssistantService } from "./modules/ai/assistant/service.js";
import { unavailableNotificationsService } from "./modules/notifications/service.js";
import type { NotificationsService } from "./modules/notifications/service.js";
import { unavailableWhatsAppTemplatesService } from "./modules/whatsapp-templates/service.js";
import type { WhatsAppTemplatesService } from "./modules/whatsapp-templates/service.js";
import { unavailableWhatsAppConnectionService } from "./modules/whatsapp-connection/service.js";
import type { WhatsAppConnectionService } from "./modules/whatsapp-connection/service.js";
import { unavailablePublicWebChatService, unavailableWebChatPageService } from "./modules/web-chat/service.js";
import type { PublicWebChatService, WebChatPageService } from "./modules/web-chat/service.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { noBillingWebhooks, type BillingWebhookService } from "./modules/billing/webhook.js";
import { unavailableWebhookIngestService } from "./webhooks/service.js";
import type { WebhookIngestService } from "./webhooks/service.js";
import { unavailableCatalogPageService, unavailablePublicCatalogService } from "./modules/public-catalog/service.js";
import type { CatalogPageService, PublicCatalogService } from "./modules/public-catalog/service.js";
import { onboardingRouter } from "./routes/onboarding.js";
import { privacyRouter } from "./routes/privacy.js";
import type { FeatureFlagsService } from "./modules/feature-flags/service.js";
import { configRouter } from "./routes/config.js";
import { healthRouter } from "./routes/health.js";
import { meRouter, meShopsRouter } from "./routes/me.js";
import { shopsRouter } from "./routes/shops.js";

// Vercel runs its own TypeScript check, which reads the default export of helmet differently from our build (error TS2349).
// The function is taken from the module here, so both checks accept it. At run time it is the same function.
type Helmet = (options: Record<string, unknown>) => RequestHandler;
const helmet = ((helmetModule as { default?: unknown }).default ?? helmetModule) as Helmet;

export interface AppDeps {
  /** Phase 259: channel switches of the admin screen. Left out: every channel is on. */
  channelGate?: ChannelGate;
  /** Phase 256: server errors go to Sentry. Left out: they are only logged. */
  errorReporter?: ErrorReporter | null;
  /** Phase 147: the feature flags (migration 59). Without it the country gate follows `ENABLED_COUNTRIES` alone. */
  featureFlags?: FeatureFlagsService;
  /** Replaceable in tests. Default: verify against the Supabase project keys. */
  tokenVerifier?: TokenVerifier;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  identityStore?: IdentityStore;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  auditStore?: AuditStore;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  privacyService?: PrivacyService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  onboardingService?: OnboardingService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  settingsService?: SettingsService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  catalogService?: CatalogService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  catalogRegistryService?: CatalogRegistryService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  catalogImportService?: CatalogImportService;
  inventoryService?: InventoryService;
  customersService?: CustomersService;
  conversationsService?: ConversationsService;
  /** Short links to customers' files (phase 22F-2). Default: answers 503 until the storage key is set (see server.ts). */
  mediaLinkService?: MediaLinkService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  publicCatalogService?: PublicCatalogService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  catalogPageService?: CatalogPageService;
  /** Website chat (phase 21). Default: answers 503 until DATABASE_URL and WEB_CHAT_TOKEN_SECRET are set (see server.ts). */
  publicWebChatService?: PublicWebChatService;
  webChatPageService?: WebChatPageService;
  whatsappConnectionService?: WhatsAppConnectionService;
  /** Phase 167: a shop's own Telegram bot (503 until DATABASE_URL). */
  telegramConnectionService?: TelegramConnectionService;
  /** Phase 185: a shop's Shopify store (503 until DATABASE_URL). */
  shopifyConnectionService?: ShopifyConnectionService;
  /** Phase 194: a shop's WooCommerce store (503 until DATABASE_URL). */
  woocommerceConnectionService?: WooCommerceConnectionService;
  /** Phase 200: a shop's Google Sheets connection (503 until DATABASE_URL). */
  googleSheetsConnectionService?: GoogleSheetsConnectionService;
  emailAddressService?: EmailAddressService;
  smsSettingsService?: SmsSettingsService;
  billingService?: BillingService;
  adminAiService?: AdminAiService;
  adminAiSetupService?: AdminAiSetupService;
  adminShopsService?: AdminShopsService;
  adminJobsService?: AdminJobsService;
  adminHealthService?: AdminHealthService;
  supportAccessService?: SupportAccessService;
  billingManualService?: BillingManualService;
  billingCheckoutService?: BillingCheckoutService;
  billingWebhookService?: BillingWebhookService;
  metaConnectionService?: MetaConnectionService;
  whatsappTemplatesService?: WhatsAppTemplatesService;
  notificationsService?: NotificationsService;
  promptsService?: PromptsService;
  limitsService?: LimitsService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  assistantService?: AssistantService;
  memoryService?: MemoryService;
  /** Orders of a shop (phase 102): the merchant path. Default: answers 503 until DATABASE_URL is set. */
  ordersService?: OrdersService;
  orderAcceptanceService?: OrderAcceptanceService;
  /** Payments of a shop (phase 106): the merchant path. Default: answers 503 until DATABASE_URL is set. */
  paymentsService?: PaymentsService;
  refundsService?: RefundsService;
  cashflowService?: CashflowService;
  cashflowApiService?: CashflowApiService;
  /** Phase 124: the refund recommendations of the merchant AI, for the people who decide on them. */
  recommendationsService?: RecommendationsService;
  /** Phase 125: the shop's set-up of its merchant assistant (switch on or off, autonomy level, tool grants). */
  assistantSetupService?: SetupService;
  customerChatService?: CustomerChatService;
  /** Phase 136: a person reads the internal notes of the assistant on a conversation. */
  notesService?: NotesService;
  /** Phase 143: a person reads and finishes the follow-up tasks the assistant set on a conversation. */
  followupsService?: FollowupsService;
  /** Deliveries of a shop (phase 118): the merchant path and the rider path. Default: answers 503 until DATABASE_URL is set. */
  deliveriesService?: DeliveriesService;
  /** Phase 174: courier jobs, settings and policy (503 until DATABASE_URL). */
  courierService?: CourierApiService;
  logisticsAdviceService?: LogisticsAdviceService;
  courierPolicy?: CourierPolicyDeps;
  returnsService?: ReturnsService;
  /** Checkout links from the merchant's own gateway (phase 107). Default: answers 503 until DATABASE_URL is set. */
  paymentGatewayService?: PaymentGatewayService;
  proposalsService?: ProposalsService;
  /** The admin API of the Company AI reports and costs (phase 97). Default: answers 503 until DATABASE_URL is set (see server.ts). */
  platformAdminService?: PlatformAdminService;
  /** Phase 160: account deletion of the signed-in person (503 until DATABASE_URL). */
  accountDeletionService?: AccountDeletionService;
  /** Phase 148: the admin API of the feature flags. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  flagsAdminService?: FlagsAdminService;
  /** Replaceable in tests. Default: answers 503 until DATABASE_URL is set (see server.ts). */
  webhookIngestService?: WebhookIngestService;
  /** Replaceable in tests. Default: counters in this process's memory (see ratelimit/store.ts). */
  rateLimitStore?: RateLimitStore;
  /** Tests use small limits. Default: DEFAULT_POLICIES. */
  rateLimitPolicies?: Policies;
}

function defaultVerifier(config: Config, logger: Logger): TokenVerifier {
  if (!config.SUPABASE_URL) {
    logger.warn("SUPABASE_URL is not set: every sign-in token will be refused");
    return rejectAllVerifier;
  }
  const base = config.SUPABASE_URL.replace(/\/+$/, "");
  return createJwksVerifier({
    getKey: createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`)),
    issuer: `${base}/auth/v1`,
  });
}

export function createApp(config: Config, logger: Logger, deps: AppDeps = {}): Express {
  const app = express();
  app.disable("x-powered-by");
  // Needed so req.ip is the client and not the proxy (per-IP limits). 0 means "no proxy in front".
  if (config.TRUST_PROXY_HOPS > 0) app.set("trust proxy", config.TRUST_PROXY_HOPS);
  app.use(requestId);
  app.use(requestLog(logger));
  // This server only sends JSON, so the page-oriented parts of the policy are shut: nothing may be
  // loaded or framed from an API answer.
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      referrerPolicy: { policy: "no-referrer" },
    }),
  );
  // Phase 297: every signed-in call from the website is first asked about (OPTIONS). Without maxAge the browser forgets the
  // answer after a few seconds, so most calls cost two trips. 7200 seconds is the most Chrome keeps.
  app.use(cors({ origin: config.WEB_ORIGIN, maxAge: 7200 }));

  // Health checks come from the platform, often and from inside: never limited.
  app.use(healthRouter());

  const limiter = new RateLimiter(deps.rateLimitStore ?? new MemoryRateLimitStore(), {
    onStoreError: (err, policy) => logger.warn({ err, policy: policy.name }, "rate limit store failed"),
  });
  const limits = createRateLimitHandlers(limiter, config.RATE_LIMIT_ENABLED, deps.rateLimitPolicies);
  if (!config.RATE_LIMIT_ENABLED) logger.warn("RATE_LIMIT_ENABLED is false: no rate limits are applied");

  // Webhooks (phase 17): raw body, their own limits, NOT the global per-IP limit (a provider sends many events from few addresses) and
  // NOT under /v1. Mounted before every JSON parser, because the signature covers the exact bytes.
  app.use("/webhooks", webhooksRouter(deps.webhookIngestService ?? unavailableWebhookIngestService, limits, deps.billingWebhookService ?? noBillingWebhooks));

  // Before the body is read: a flood is refused without parsing anything.
  app.use(limits.ip);
  app.use("/v1", noStore, jsonOnly);
  // The product import sends up to 500 rows per call: this one route may carry a larger body. Parsed here, so the global
  // 100 KB parser below leaves it alone. Every other route keeps the small limit.
  app.use("/v1/shops/:shopId/products/import", express.json({ limit: "1mb" }));
  app.use(express.json({ limit: "100kb" }));

  app.use("/v1/config", configRouter(config, deps.featureFlags));
  // The public catalog page: no sign-in. Mounted BEFORE the signed-in router below, so nothing about a person is read here.
  app.use("/v1/public/catalog", publicCatalogRouter(deps.publicCatalogService ?? unavailablePublicCatalogService, limits));
  // The website chat widget (phase 21): no sign-in either. The visitor proves themselves with a signed token, never with a profile.
  app.use("/v1/public/cashflow", publicCashflowRouter(deps.cashflowApiService ?? unavailableCashflowApiService, limits));
  app.use("/v1/public/chat", publicWebChatRouter(deps.publicWebChatService ?? unavailablePublicWebChatService, limits));

  const verify = deps.tokenVerifier ?? defaultVerifier(config, logger);
  const store = deps.identityStore ?? unavailableStore;
  const api = Router();
  api.use(limits.authFailures);
  api.use(requireAuth(verify, logger));
  api.use(loadProfile(store));
  api.use(limits.user);
  api.use(loadSecurity(store));
  // These two stay open to a password-only or unconfirmed session so the app can learn what is missing.
  api.use(meRouter(config.REQUIRE_VERIFIED_EMAIL));
  api.use(enforceSecurity(config.REQUIRE_VERIFIED_EMAIL));
  // Phase 162: while a deletion request waits, only /me, /me/security and /me/delete answer. Installed only when the service exists (the server always has it).
  const deletionGuard = deps.accountDeletionService ? createDeletionWaitGuard(deps.accountDeletionService) : null;
  if (deletionGuard) api.use(deletionGuard.middleware);
  api.use(meShopsRouter(store));
  // Phase 160: account deletion of the signed-in person (starting it needs the second factor). No shop.
  api.use("/me/delete", accountDeletionRouter(deletionGuard && deps.accountDeletionService ? withInvalidation(deps.accountDeletionService, deletionGuard) : (deps.accountDeletionService ?? unavailableAccountDeletionService), limits));
  // Before /shops so the longer path is matched by its own router (permission audit.read).
  // Phase 97: staff only, no shop. The database decides who may do what; before /shops so the longer path is matched first.
  api.use("/admin/company-ai", adminCompanyAiRouter(deps.platformAdminService ?? unavailablePlatformAdminService, limits));
  api.use("/admin/sms", adminSmsRouter(deps.smsSettingsService ?? unavailableSmsSettingsService, limits));
  api.use("/admin/shops", adminShopsRouter(deps.adminShopsService ?? unavailableAdminShopsService, limits));
  api.use("/client-errors", clientErrorsRouter(deps.errorReporter ?? null, logger, limits));
  api.use("/admin/health", adminHealthRouter(deps.adminHealthService ?? unavailableAdminHealthService, limits));
  api.use("/admin/jobs", adminJobsRouter(deps.adminJobsService ?? unavailableAdminJobsService, limits));
  api.use("/admin/support", adminSupportRouter(deps.supportAccessService ?? unavailableSupportAccessService, limits));
  api.use("/admin/ai-setup", adminAiSetupRouter(deps.adminAiSetupService ?? unavailableAdminAiSetupService, limits));
  api.use("/admin/ai", adminAiRouter(deps.adminAiService ?? unavailableAdminAiService, limits));
  api.use("/admin/billing", adminBillingRouter(deps.billingService ?? unavailableBillingService, limits, deps.billingCheckoutService ?? unavailableBillingCheckoutService, deps.billingManualService ?? unavailableBillingManualService));
  api.use("/admin/feature-flags", adminFeatureFlagsRouter(deps.flagsAdminService ?? unavailableFlagsAdminService, limits));
  api.use("/shops/:shopId/audit", auditRouter(store, deps.auditStore ?? unavailableAuditStore, limits));
  api.use("/catalog", catalogRouter(deps.catalogRegistryService ?? unavailableCatalogRegistryService, limits));
  api.use("/shops/:shopId/products", productsRouter(store, deps.catalogService ?? unavailableCatalogService, deps.catalogImportService ?? unavailableCatalogImportService, limits));
  api.use("/shops/:shopId/catalog-page", catalogPageRouter(store, deps.catalogPageService ?? unavailableCatalogPageService, limits));
  api.use("/shops/:shopId/web-chat", webChatRouter(store, deps.webChatPageService ?? unavailableWebChatPageService, limits));
  api.use("/shops/:shopId/whatsapp", whatsAppConnectionRouter(store, deps.whatsappConnectionService ?? unavailableWhatsAppConnectionService, limits, deps.channelGate));
  api.use("/shops/:shopId/google-sheets", googleSheetsConnectionRouter(store, deps.googleSheetsConnectionService ?? unavailableGoogleSheetsConnectionService, limits, deps.channelGate));
  api.use("/shops/:shopId/support-access", supportAccessRouter(store, deps.supportAccessService ?? unavailableSupportAccessService, limits));
  api.use("/shops/:shopId/billing", billingRouter(store, deps.billingService ?? unavailableBillingService, limits, deps.billingCheckoutService ?? unavailableBillingCheckoutService, deps.billingManualService ?? unavailableBillingManualService));
  api.use("/shops/:shopId/sms", smsRouter(store, deps.smsSettingsService ?? unavailableSmsSettingsService, limits));
  api.use("/shops/:shopId/email-address", emailAddressRouter(store, deps.emailAddressService ?? unavailableEmailAddressService, limits));
  api.use("/shops/:shopId/woocommerce", woocommerceConnectionRouter(store, deps.woocommerceConnectionService ?? unavailableWooCommerceConnectionService, limits, deps.channelGate));
  api.use("/shops/:shopId/shopify", shopifyConnectionRouter(store, deps.shopifyConnectionService ?? unavailableShopifyConnectionService, limits, deps.channelGate));
  api.use("/shops/:shopId/meta-chat", metaChatRouter(store, deps.metaConnectionService ?? unavailableMetaConnectionService, limits, deps.channelGate));
  api.use("/shops/:shopId/telegram", telegramConnectionRouter(store, deps.telegramConnectionService ?? unavailableTelegramConnectionService, limits, deps.channelGate));
  api.use(
    "/shops/:shopId/whatsapp",
    whatsAppTemplatesRouter(store, deps.whatsappTemplatesService ?? unavailableWhatsAppTemplatesService, deps.conversationsService ?? unavailableConversationsService, limits),
  );
  api.use("/shops/:shopId/notifications", notificationsRouter(store, deps.notificationsService ?? unavailableNotificationsService, limits));
  api.use("/shops/:shopId/ai/prompts", aiPromptsRouter(store, deps.promptsService ?? unavailablePromptsService, limits));
  api.use("/shops/:shopId/ai/limits", aiLimitsRouter(store, deps.limitsService ?? unavailableLimitsService, limits));
  api.use("/shops/:shopId/ai/assistant", aiAssistantRouter(store, deps.assistantService ?? unavailableAssistantService, limits));
  api.use("/shops/:shopId/ai/memory", aiMemoryRouter(store, deps.memoryService ?? unavailableMemoryService, limits));
  api.use("/shops/:shopId/orders", ordersRouter(store, deps.ordersService ?? unavailableOrdersService, deps.orderAcceptanceService ?? unavailableOrderAcceptanceService, limits));
  api.use("/shops/:shopId/payments", paymentsRouter(store, deps.paymentsService ?? unavailablePaymentsService, deps.paymentGatewayService ?? unavailablePaymentGatewayService, limits));
  api.use("/shops/:shopId/cashflow", cashflowRouter(store, deps.cashflowService ?? unavailableCashflowService, limits, deps.cashflowApiService ?? unavailableCashflowApiService));
  api.use("/shops/:shopId/refunds", refundsRouter(store, deps.refundsService ?? unavailableRefundsService, limits));
  api.use("/shops/:shopId/ai/logistics", aiLogisticsRouter(store, deps.logisticsAdviceService ?? unavailableLogisticsAdviceService, limits));
  api.use("/shops/:shopId/courier", courierRouter(store, deps.courierService ?? unavailableCourierApiService, deps.courierPolicy ?? null, limits));
  api.use("/shops/:shopId/deliveries", deliveriesRouter(store, deps.deliveriesService ?? unavailableDeliveriesService, limits));
  api.use("/shops/:shopId/returns", returnsRouter(store, deps.returnsService ?? unavailableReturnsService, limits));
  api.use("/shops/:shopId/ai/assistant-setup", aiAssistantSetupRouter(store, deps.assistantSetupService ?? unavailableSetupService, limits));
  api.use("/shops/:shopId/ai/customer-chat", aiCustomerChatRouter(store, deps.customerChatService ?? unavailableCustomerChatService, limits));
  api.use("/shops/:shopId/ai/notes", aiNotesRouter(store, deps.notesService ?? unavailableNotesService, limits));
  api.use("/shops/:shopId/ai/followups", aiFollowupsRouter(store, deps.followupsService ?? unavailableFollowupsService, limits));
  api.use("/shops/:shopId/ai/recommendations", aiRecommendationsRouter(store, deps.recommendationsService ?? unavailableRecommendationsService, limits));
  api.use("/shops/:shopId/ai/proposals", aiProposalsRouter(store, deps.proposalsService ?? unavailableProposalsService, limits));
  api.use("/shops/:shopId/inventory", inventoryRouter(store, deps.inventoryService ?? unavailableInventoryService, limits));
  api.use("/shops/:shopId/customers", customersRouter(store, deps.customersService ?? unavailableCustomersService, limits));
  api.use("/shops/:shopId/conversations", conversationsRouter(store, deps.conversationsService ?? unavailableConversationsService, limits));
  api.use("/shops/:shopId/conversations", messageMediaRouter(store, deps.mediaLinkService ?? unavailableMediaLinkService, limits));
  api.use("/shops/:shopId/settings", settingsRouter(store, deps.settingsService ?? unavailableSettingsService, limits));
  api.use("/shops/:shopId/onboarding", onboardingRouter(store, deps.onboardingService ?? unavailableOnboardingService, limits));
  api.use("/shops/:shopId/privacy", privacyRouter(store, deps.privacyService ?? unavailablePrivacyService, limits));
  api.use("/shops", shopsRouter(store, config, limits, deps.featureFlags));
  app.use("/v1", api);

  app.use(notFound);
  app.use(errorHandler(logger, deps.errorReporter ?? null));
  return app;
}

/** After a start or a cancel the wait guard forgets the person at once (phase 162). */
function withInvalidation(service: AccountDeletionService, guard: { invalidate(userId: string): void }): AccountDeletionService {
  return {
    ...service,
    request: async (userId, body) => {
      try {
        return await service.request(userId, body);
      } finally {
        guard.invalidate(userId);
      }
    },
    cancel: async (userId) => {
      try {
        await service.cancel(userId);
      } finally {
        guard.invalidate(userId);
      }
    },
  };
}

let defaultApp: express.Express | null = null;
let initPromise: Promise<void> | null = null;
export let isServerless = false;
export function setDefaultApp(a: express.Express): void {
  defaultApp = a;
}
export default async function handler(req: express.Request, res: express.Response): Promise<void> {
  isServerless = true;
  if (!defaultApp) {
    initPromise ??= import("./server.js").then((m) => { defaultApp ??= m.default; });
    await initPromise;
  }
  if (!defaultApp) {
    res.status(503).json({ error: "App not initialized" });
    return;
  }
  defaultApp(req, res);
}
