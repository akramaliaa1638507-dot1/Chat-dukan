import { createEmailHandler } from "./modules/email/handler.js";
import { EMAIL_SEND_EVENT } from "./modules/email/events.js";
import { createMetaHandler } from "./modules/meta-chat/handler.js";
import { createMetaClient } from "./modules/meta-chat/client.js";
import { META_SEND_EVENT } from "./modules/meta-chat/events.js";
import { createMetaSendHandler } from "./modules/meta-chat/send.js";
import { withOrderSms } from "./modules/sms/handler.js";
import { createTwilioSmsSender } from "./modules/sms/twilio.js";
import { createEmailSendHandler } from "./modules/email/send.js";
import { createChannelGate, gatedHandler } from "./modules/feature-flags/channel-gate.js";
import { createFeatureFlagsService } from "./modules/feature-flags/service.js";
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
import { createFulfilmentService, orderEventAckHandlers, pgOrderPaid, pgOrdersRepo } from "./modules/orders/index.js";
import { pgAssistantStore } from "./modules/ai/runtime/assistant-store.js";
import { pgConversationsRepo } from "./modules/conversations/index.js";
import { createInboundService } from "./modules/conversations/inbound.js";
import { DELIVER_NOTIFICATION_EVENT, NOTIFY_MESSAGE_EVENT, createDeliverHandler, createExpoSender, createNotifyMessageHandler, createSendGridSender, notifyOnStoredMessage, pgDeliveryRepo, pgNotificationsRepo } from "./modules/notifications/index.js";
import { pgCustomersRepo } from "./modules/customers/index.js";
import { WHATSAPP_PROVIDER_KEY, WHATSAPP_SEND_EVENT, createWhatsAppHandler, createWhatsAppSendHandler, pgSendRepo } from "./modules/whatsapp/index.js";
import { DEFAULT_POLICIES, MemoryRateLimitStore, RateLimiter } from "./ratelimit/index.js";
import { TELEGRAM_PROVIDER_KEY, TELEGRAM_SEND_EVENT, createTelegramClient, createTelegramHandler, createTelegramSendHandler } from "./modules/telegram/index.js";
import { SHOPIFY_IMPORT_EVENT, SHOPIFY_PROVIDER_KEY, createShopifyCancelHandler, createShopifyClient, createShopifyExportHandler, createShopifyHandler, createShopifyImportHandler } from "./modules/shopify/index.js";
import { createWooCommerceClient } from "./modules/woocommerce/client.js";
import { WOOCOMMERCE_IMPORT_EVENT, WOOCOMMERCE_PRODUCT_EVENT, WOOCOMMERCE_REGISTER_EVENT } from "./modules/woocommerce/events.js";
import { createGoogleSheetsApi } from "./modules/google-sheets/api.js";
import { GOOGLE_SHEETS_SYNC_EVENT } from "./modules/google-sheets/events.js";
import { createSheetsSyncHandler } from "./modules/google-sheets/sync.js";
import { createWooCommerceImportHandler } from "./modules/woocommerce/import.js";
import { createWooCommerceProductHandler, createWooCommerceRegisterHandler, createWooCommerceWebhookHandler } from "./modules/woocommerce/webhooks.js";
import { WOOCOMMERCE_PROVIDER_KEY } from "./modules/woocommerce/provider.js";
import { createWooCommerceCancelHandler, createWooCommerceExportHandler } from "./modules/woocommerce/orders.js";
import { safeGet } from "./modules/woocommerce/safe-http.js";
import { pgShopRunning } from "./jobs/shop-running.js";
import { createSupabaseAuthAdmin, pgAccountEraseRepo } from "./modules/account-deletion/index.js";
import { pgPrivacyRepo, retentionTargets } from "./modules/privacy/index.js";
import { keyRingFromConfig, pgCredentialStore } from "./secrets/index.js";
import { metaFromConfig } from "./modules/whatsapp-connection/index.js";
import { createGraphMedia, createMediaDownloader, createMediaStorage, pgMediaRepo } from "./modules/media/index.js";
import { createWebhookInbox, pgWebhookInboxRepo } from "./webhooks/index.js";
import { ORDER_CANCELLED_EVENT } from "./modules/payments/index.js";
import { createDeliveriesService, deliveryEventAckHandlers, deliveryEventHandlers, pgDeliveriesRepo } from "./modules/deliveries/index.js";
import { courierRegistry } from "./couriers/registry.js";
import { courierActionHandlers } from "./modules/courier-booking/actions.js";
import { courierBookingHandlers } from "./modules/courier-booking/handlers.js";
import { courierTrackingEntries, pgTrackingRepo } from "./modules/courier-booking/tracking.js";
import { pgCourierBookingReads } from "./modules/courier-booking/reads.js";
import { pgCourierBookingRepo } from "./modules/courier-booking/repo.js";
import { combineOutboxHandlers, createOrderCancelledRefundHandler, createRefundsService, pgRefundsRepo } from "./modules/refunds/index.js";
import { createPaymentGatewayService, createPaymentsService, credentialStoreGatewayCredentials, gatewayWebhookEntries, paymentEventHandlers, paymentGateways, paymentProofEvent, pgPaymentsRepo } from "./modules/payments/index.js";
import { adaptersFromConfig, createAdapterRegistry, createCircuitBreaker } from "./modules/ai/provider/index.js";
import { AGENT_RUN_EVENT_TYPE, QUEUE } from "./jobs/catalog.js";
import { createAiGateway, pgGatewayPorts } from "./modules/ai/gateway/index.js";
import { createNarrator, createReportStore } from "./modules/ai/platform-narrative/index.js";
import { createPlatformJobRepo, createRoleScopedSource } from "./modules/ai/platform-job/index.js";
import { AGENT_RUN_MAX_ATTEMPTS, pgAgentRunHandler } from "./modules/ai/runtime/index.js";
import { createPgToolExecutor } from "./modules/ai/tools/store.js";
import { createMemoryContextProvider, createShopContextProvider, pgMemoryContextReads, pgShopContextReads } from "./modules/ai/context/index.js";
import { PROPOSAL_APPROVED_EVENT } from "./modules/ai/proposals/events.js";
import { createProposalExecuteHandler } from "./modules/ai/proposals/handler.js";
import { pgShopsWithStaleProposals, pgSweepPort } from "./modules/ai/proposals/sweep-repo.js";
import { registerInsightTools } from "./modules/ai/tools/insights.js";
import { registerCashflowTools } from "./modules/ai/tools/cashflow.js";
import { registerLogisticsExceptionTools } from "./modules/ai/tools/logistics-exceptions.js";
import { registerRefundRecommendationTools } from "./modules/ai/tools/refund-recommendations.js";
import { registerRefundRequestTools } from "./modules/ai/tools/refund-requests.js";
import { registerCatalogPriceTools } from "./modules/ai/tools/catalog-prices.js";
import { registerFollowupTools } from "./modules/ai/tools/followup-tasks.js";
import { registerInventoryCorrectionTools } from "./modules/ai/tools/inventory-corrections.js";
import { registerConversationHandoffTools } from "./modules/ai/tools/conversation-handoffs.js";
import { registerConversationNoteTools } from "./modules/ai/tools/conversation-notes.js";
import { toolRegistry } from "./modules/ai/tools/registry.js";
import { ASSISTANT_MESSAGE_EVENT, ASSISTANT_START_RETRY, createAssistantStartHandler, pgAssistantStartReads } from "./modules/ai/assistant/index.js";
import { createLogisticsStartHandler, LOGISTICS_ADVICE_EVENT } from "./modules/ai/runtime/logistics-run.js";
import { createPromptEvalHandler, evalTaskFor, pgEvalPorts, pgPromptsRepo, PROMPT_EVAL_EVENT } from "./modules/ai/prompts/index.js";
import { createMatchingService, pgMatchRepo } from "./modules/ai/matching/index.js";
import { createOrderContextService, pgContextRepo } from "./modules/ai/validation/index.js";
import { CUSTOMER_TURN_EVENT, aiTurnOnStoredMessage, composeAfterStore, createCustomerTurnHandler, imageTurnEvent, pgTurnReads, voiceTurnEvent } from "./modules/ai/pipeline/index.js";
import { IMAGE_ANALYZE_EVENT, IMAGE_MAX_ATTEMPTS, createAnalyzeHandler, imageAnalyzeEvent, pgImageReads } from "./modules/ai/images/index.js";
import { VOICE_MAX_ATTEMPTS, VOICE_TRANSCRIBE_EVENT, createTranscribeHandler, pgVoiceReads, voiceTranscribeEvent } from "./modules/ai/voice/index.js";

import { usageGate } from "./modules/billing/usage.js";
import { startErrorReporting } from "./observability/start.js";

/**
 * The worker: the second service of the same code (docs/03 section 11). It runs the dispatcher, the job queue workers and the cron
 * schedules. It serves no HTTP. Start command: `pnpm --filter @chatdukan/backend start:worker`.
 */
const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const errorReporter = startErrorReporting(config, logger);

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
  limiter: new RateLimiter(new MemoryRateLimitStore(), { onStoreError: (err, policy) => logger.warn({ err, policy: policy.name }, "rate limit store failed") }),
  policies: { soft: DEFAULT_POLICIES.customerInbound, hard: DEFAULT_POLICIES.customerInboundHard },
  // Phase 23-1: a stored customer message also writes its notification event, in the same transaction.
  // Phase 28B-2: and, when the AI may answer, the event that asks for its reply (also in the same transaction).
  afterStore: composeAfterStore(notifyOnStoredMessage(outbox), aiTurnOnStoredMessage(outbox)),
});
// Customers' files (phase 22F-2): the storage key, the Supabase URL, the secrets keys and the Graph version must all be set. Without any of
// them no file is downloaded (messages keep their text marker) and no file is deleted; files marked for deletion wait.
const mediaStorage = config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY ? createMediaStorage({ url: config.SUPABASE_URL, serviceKey: config.SUPABASE_SERVICE_ROLE_KEY }) : null;
if (mediaStorage) {
  await mediaStorage.ensureBucket().catch(() => logger.warn("the bucket customer-media could not be checked at start; it is created on the first upload"));
} else {
  logger.warn("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set: customers' files are not downloaded or deleted");
}
const mediaIntake =
  mediaStorage && keyRing && config.META_GRAPH_VERSION
    ? createMediaDownloader({ tx, repo: pgMediaRepo, graph: createGraphMedia({ version: config.META_GRAPH_VERSION }), storage: mediaStorage, credentials: pgCredentialStore(tx, keyRing) })
    : null;
if (mediaStorage && !mediaIntake) logger.warn("customers' files are not downloaded: the secrets keys or META_GRAPH_VERSION are missing");

// Same keys as the provider registry of the API (modules/whatsapp, brief item 201 and following): a provider and its handler come together.
// Payments (phase 109): the worker side of the payment service (cancel the payments of a cancelled order, take a customer's payment screenshot as a proof).
const paymentsService = createPaymentsService({ tx, repo: pgPaymentsRepo });
// Payment gateways (phase 108): a webhook of a gateway is only a pointer; the service asks the provider itself. No gateway is registered yet.
const paymentGatewayService = createPaymentGatewayService({
  tx, repo: pgPaymentsRepo, registry: paymentGateways,
  credentials: keyRing ? credentialStoreGatewayCredentials({ tx, store: pgCredentialStore(tx, keyRing) }) : { load: async () => null },
});
const webhookHandlers = createWebhookHandlerRegistry([
  // Phase 166: customer messages of a shop's own Telegram bot (the webhook route and the registration of the provider come in phase 167).
  { providerKey: TELEGRAM_PROVIDER_KEY, handler: createTelegramHandler({ inbound }) },
  // Phase 221: Messenger and Instagram text messages.
  { providerKey: "messenger", handler: createMetaHandler({ channel: "messenger", inbound }) },
  { providerKey: "instagram", handler: createMetaHandler({ channel: "instagram", inbound }) },
  { providerKey: "email", handler: createEmailHandler({ inbound }) },
  ...gatewayWebhookEntries(paymentGateways, paymentGatewayService),
  // Phase 185: a removed Shopify app ends the connection. Product sync: phase 186.
  { providerKey: WOOCOMMERCE_PROVIDER_KEY, handler: createWooCommerceWebhookHandler() },
  { providerKey: SHOPIFY_PROVIDER_KEY, handler: createShopifyHandler({ credentials: keyRing ? pgCredentialStore(tx, keyRing) : null }) },
  // Phase 173: tracking webhooks of couriers. Empty until a real courier adapter is registered.
  ...courierTrackingEntries(courierRegistry, { repo: pgTrackingRepo, deliveries: createDeliveriesService({ tx, repo: pgDeliveriesRepo, outbox }) }),
  { providerKey: WHATSAPP_PROVIDER_KEY, handler: createWhatsAppHandler({ inbound, statuses: pgSendRepo, voice: voiceTranscribeEvent, image: imageAnalyzeEvent, ...(mediaIntake ? { media: mediaIntake } : {}) }) },
]);

// Sending replies on WhatsApp (phase 22C) needs the Meta app settings AND the secrets keys. Without them no sender is registered: queued
// replies stay pending in the outbox (they are not lost) and the worker says so once at start.
const meta = metaFromConfig(config, process.env);
if (!meta || !keyRing) logger.warn("WhatsApp sending is off: Meta app settings or secrets keys are missing; queued WhatsApp replies wait");
// Notifications outside the app (phase 23-3). Email needs the SendGrid key AND a verified sender address; phone push goes through Expo (no key needed).
const emailSender = config.SENDGRID_API_KEY && config.EMAIL_FROM ? createSendGridSender({ apiKey: config.SENDGRID_API_KEY, from: config.EMAIL_FROM }) : null;
if (!emailSender) logger.warn("SENDGRID_API_KEY or EMAIL_FROM is not set: notification emails are not sent");
const pushSender = createExpoSender(config.EXPO_ACCESS_TOKEN ? { accessToken: config.EXPO_ACCESS_TOKEN } : {});
// Phase 24B: the AI gateway, the only caller of a provider. A provider without a key is simply not registered. Its first user is the
// evaluation of prompt versions (phase 25C, below); the agent runtime (phase 33A) comes later and receives it from here too.
const aiAdapters = adaptersFromConfig(config);
const planUsage = config.BILLING_ENFORCED === "true" ? { usage: usageGate } : {};
/** Phase 259/260: the channel switches, asked by the send handlers. */
const channelGate = createChannelGate({ tx, flags: createFeatureFlagsService({ tx }) });
const aiGateway = createAiGateway(pgGatewayPorts({ tx, flags: createFeatureFlagsService({ tx }), disabledScopes: config.AI_DISABLED_SCOPES, rates: { shopPerMinute: config.AI_SHOP_CALLS_PER_MINUTE, conversationPerHour: config.AI_CONVERSATION_CALLS_PER_HOUR, pauseAfterRefusals: config.AI_AUTO_PAUSE_REFUSALS } }), {
  adapters: createAdapterRegistry(aiAdapters),
  breaker: createCircuitBreaker(),
});
logger.info({ aiProviders: aiAdapters.map((a) => a.key) }, "AI gateway ready");

// Phase 216: order SMS. Needs all three Twilio settings; without them nothing is texted and the other listeners run as before.
const smsSender = config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_SENDER
  ? createTwilioSmsSender({ accountSid: config.TWILIO_ACCOUNT_SID, authToken: config.TWILIO_AUTH_TOKEN, sender: config.TWILIO_SENDER })
  : null;

const outboxHandlers = createOutboxHandlerRegistry(withOrderSms([
  // Phase 102: the order events that have no listener yet are acknowledged so they do not retry and die (modules/orders/events.ts); `order.cancelled` has one since phase 109 (payments).
  ...orderEventAckHandlers,
  // Phase 195: read a connected WooCommerce store. Needs the credential key; without it rows stay queued.
  ...(keyRing
    ? [{ eventType: WOOCOMMERCE_IMPORT_EVENT, retry: { maxAttempts: 8, baseSeconds: 60, capSeconds: 1800 }, handler: gatedHandler(channelGate, "woocommerce", createWooCommerceImportHandler({ client: createWooCommerceClient(safeGet), credentials: pgCredentialStore(tx, keyRing) })) }]
    : []),
  // Phase 196: one changed product, and creating the webhooks in the store.
  ...(keyRing
    ? [
        { eventType: WOOCOMMERCE_PRODUCT_EVENT, retry: { maxAttempts: 6, baseSeconds: 30, capSeconds: 900 }, handler: gatedHandler(channelGate, "woocommerce", createWooCommerceProductHandler({ client: createWooCommerceClient(safeGet), credentials: pgCredentialStore(tx, keyRing) })) },
        { eventType: WOOCOMMERCE_REGISTER_EVENT, retry: { maxAttempts: 6, baseSeconds: 60, capSeconds: 1800 }, handler: gatedHandler(channelGate, "woocommerce", createWooCommerceRegisterHandler({ client: createWooCommerceClient(safeGet), credentials: pgCredentialStore(tx, keyRing), publicApiUrl: config.PUBLIC_API_URL ?? null })) },
      ]
    : []),
  // Phase 190: an accepted order of a shop with a connected Shopify store is created there; other shops: nothing happens.
  { eventType: "order.accepted", retry: { maxAttempts: 8, baseSeconds: 30, capSeconds: 900 }, handler: combineOutboxHandlers(gatedHandler(channelGate, "shopify", createShopifyExportHandler(keyRing && config.SHOPIFY_CLIENT_ID && config.SHOPIFY_CLIENT_SECRET ? { client: createShopifyClient(), credentials: pgCredentialStore(tx, keyRing), app: { clientId: config.SHOPIFY_CLIENT_ID, clientSecret: config.SHOPIFY_CLIENT_SECRET } } : null, createStockOps(pgInventoryRepo))), gatedHandler(channelGate, "woocommerce", createWooCommerceExportHandler(keyRing ? { client: createWooCommerceClient(safeGet), credentials: pgCredentialStore(tx, keyRing) } : null, createStockOps(pgInventoryRepo)))) },
  // Phase 118 and 119: `delivery.requested` and `delivery.failed` are acknowledged; the other four make the order move (fulfilling, stock sold, completed) and confirm the cash on delivery payment.
  ...deliveryEventAckHandlers,
  // Phase 174: a merchant's retry, cancel and cash record of a courier job.
  ...courierActionHandlers({
    tx,
    repo: pgCourierBookingRepo,
    reads: pgCourierBookingReads,
    couriers: courierRegistry,
    deliveries: createDeliveriesService({ tx, repo: pgDeliveriesRepo, outbox }),
    credentials: keyRing ? (shopId, accountId) => pgCredentialStore(tx, keyRing).get(shopId, accountId, { type: "system" }) : null,
  }),
  // Phase 172: courier booking. No real courier adapter is registered yet, so every job is held for a person.
  ...courierBookingHandlers({
    tx,
    repo: pgCourierBookingRepo,
    reads: pgCourierBookingReads,
    couriers: courierRegistry,
    deliveries: createDeliveriesService({ tx, repo: pgDeliveriesRepo, outbox }),
    credentials: keyRing ? (shopId, accountId) => pgCredentialStore(tx, keyRing).get(shopId, accountId, { type: "system" }) : null,
  }),
  ...deliveryEventHandlers({ fulfilment: createFulfilmentService({ tx, repo: pgOrdersRepo, stock: createStockOps(pgInventoryRepo), paid: pgOrderPaid }), payments: paymentsService }),
  // Phase 114: `order.cancelled` first cancels the waiting payments (phase 109), then opens refund requests for the money already paid. One handler per event type, so both run here.
  ...paymentEventHandlers(paymentsService).map((e) => (e.eventType === ORDER_CANCELLED_EVENT ? { ...e, handler: combineOutboxHandlers(combineOutboxHandlers(combineOutboxHandlers(e.handler, createOrderCancelledRefundHandler(createRefundsService({ tx, repo: pgRefundsRepo }))), createShopifyCancelHandler(keyRing && config.SHOPIFY_CLIENT_ID && config.SHOPIFY_CLIENT_SECRET ? { client: createShopifyClient(), credentials: pgCredentialStore(tx, keyRing), app: { clientId: config.SHOPIFY_CLIENT_ID, clientSecret: config.SHOPIFY_CLIENT_SECRET } } : null)), createWooCommerceCancelHandler(keyRing ? { client: createWooCommerceClient(safeGet), credentials: pgCredentialStore(tx, keyRing) } : null)) } : e)),
  ...(meta && keyRing
    ? [{ eventType: WHATSAPP_SEND_EVENT, retry: { maxAttempts: 5, baseSeconds: 15, capSeconds: 600 }, handler: createWhatsAppSendHandler({ repo: pgSendRepo, graph: meta.graph, credentials: pgCredentialStore(tx, keyRing), gate: channelGate }) }]
    : []),
  // Phase 168: replies on a shop's own Telegram bot. Needs the credential key (the bot token is stored encrypted); without it replies stay queued.
  ...(keyRing
    ? [{ eventType: TELEGRAM_SEND_EVENT, retry: { maxAttempts: 5, baseSeconds: 15, capSeconds: 600 }, handler: createTelegramSendHandler({ repo: pgSendRepo, client: createTelegramClient(), credentials: pgCredentialStore(tx, keyRing), gate: channelGate }) }]
    : []),
  // Phase 222: Messenger and Instagram replies. Needs the credential key and the Graph version.
  ...(keyRing && config.META_GRAPH_VERSION
    ? [{ eventType: META_SEND_EVENT, retry: { maxAttempts: 5, baseSeconds: 15, capSeconds: 600 }, handler: createMetaSendHandler({ repo: pgSendRepo, client: createMetaClient({ version: config.META_GRAPH_VERSION }), credentials: pgCredentialStore(tx, keyRing), gate: channelGate }) }]
    : []),
  // Phase 206: merchant replies by email. Without the key or the domain they stay queued.
  ...(config.SENDGRID_API_KEY && config.EMAIL_INBOUND_DOMAIN
    ? [{ eventType: EMAIL_SEND_EVENT, retry: { maxAttempts: 5, baseSeconds: 30, capSeconds: 900 }, handler: createEmailSendHandler({ repo: pgSendRepo, sender: createSendGridSender({ apiKey: config.SENDGRID_API_KEY, from: `noreply@${config.EMAIL_INBOUND_DOMAIN}` }), inboundDomain: config.EMAIL_INBOUND_DOMAIN }) }]
    : []),
  // Phase 201: the order sheet in Google. Needs the Google app and the credential key; without them rows stay queued.
  ...(keyRing && config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
    ? [{ eventType: GOOGLE_SHEETS_SYNC_EVENT, retry: { maxAttempts: 5, baseSeconds: 30, capSeconds: 900 }, handler: gatedHandler(channelGate, "google_sheets", createSheetsSyncHandler({ api: createGoogleSheetsApi(), credentials: pgCredentialStore(tx, keyRing), app: { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET } })) }]
    : []),
  // Phase 186: the first import of a connected Shopify store. Needs the app and the credential key; without them rows stay queued.
  ...(keyRing && config.SHOPIFY_CLIENT_ID && config.SHOPIFY_CLIENT_SECRET
    ? [{ eventType: SHOPIFY_IMPORT_EVENT, retry: { maxAttempts: 8, baseSeconds: 30, capSeconds: 900 }, handler: gatedHandler(channelGate, "shopify", createShopifyImportHandler({ client: createShopifyClient(), credentials: pgCredentialStore(tx, keyRing), app: { clientId: config.SHOPIFY_CLIENT_ID, clientSecret: config.SHOPIFY_CLIENT_SECRET } })) }]
    : []),
  // Phase 23-1: the in app notification of a stored customer message. It needs no outside service, so it is always registered.
  { eventType: NOTIFY_MESSAGE_EVENT, handler: createNotifyMessageHandler({ repo: pgNotificationsRepo }) },
  { eventType: DELIVER_NOTIFICATION_EVENT, retry: { maxAttempts: 5, baseSeconds: 30, capSeconds: 900 }, handler: createDeliverHandler({ repo: pgDeliveryRepo, email: emailSender, push: pushSender }) },
  // Phase 25C: the evaluation of a prompt version. It calls the AI gateway, so the emergency AI switch holds these rows back (ai: true).
  { eventType: PROMPT_EVAL_EVENT, ai: true, retry: { maxAttempts: 3, baseSeconds: 60, capSeconds: 600 }, handler: createPromptEvalHandler({ repo: pgPromptsRepo, ports: pgEvalPorts(tx), gateway: aiGateway, tasks: evalTaskFor }) },
  // Phase 28B-2: the AI reply to one stored customer message (extraction, matching, address check, reply). Calls the AI gateway, so ai: true.
  { eventType: CUSTOMER_TURN_EVENT, ai: true, retry: { maxAttempts: 3, baseSeconds: 30, capSeconds: 300 }, handler: createCustomerTurnHandler({ turn: { gateway: aiGateway, matching: createMatchingService({ tx, repo: pgMatchRepo }), context: createOrderContextService({ tx, repo: pgContextRepo }) }, reads: pgTurnReads, conversations: pgConversationsRepo, customers: pgCustomersRepo, agents: pgPromptsRepo, notifications: pgNotificationsRepo, ...planUsage }) },
  // Phase 31B: the transcript of one stored voice note, then the follow-up event of the reply turn. Calls the AI gateway, so ai: true.
  { eventType: VOICE_TRANSCRIBE_EVENT, ai: true, retry: { maxAttempts: VOICE_MAX_ATTEMPTS, baseSeconds: 30, capSeconds: 300 }, handler: createTranscribeHandler({ reads: pgVoiceReads, conversations: pgConversationsRepo, agents: pgPromptsRepo, gateway: aiGateway, storage: mediaStorage, turnEvent: voiceTurnEvent, ...planUsage }) },
  // Phase 32B: the analysis of one stored customer picture, then the follow-up event of the reply turn. Calls the AI gateway, so ai: true.
  { eventType: IMAGE_ANALYZE_EVENT, ai: true, retry: { maxAttempts: IMAGE_MAX_ATTEMPTS, baseSeconds: 30, capSeconds: 300 }, handler: createAnalyzeHandler({ reads: pgImageReads, conversations: pgConversationsRepo, agents: pgPromptsRepo, gateway: aiGateway, storage: mediaStorage, turnEvent: imageTurnEvent, paymentProof: paymentProofEvent, ...planUsage }) },
  // Phase 33A-3b-1: one run of an AI agent (bounded loop, tool executor). Phase 33A-3b-2: the model is the AI gateway (task agent_step). The
  // message building is NOT wired yet (prepare returns null), so every run still closes as blocked before any model call; nothing creates an
  // agent.run event yet (33A-3c). Own queue, marked ai: the emergency AI switch holds these rows.
  // Phase 33B-2: one stored user message of an assistant thread becomes one agent run (run row and agent.run event, one transaction). It calls no AI
  // itself, but it starts paid work, so the emergency AI switch holds these rows too (ai: true). A thread that is still busy is tried again later.
  { eventType: ASSISTANT_MESSAGE_EVENT, ai: true, retry: ASSISTANT_START_RETRY, handler: createAssistantStartHandler({ assistant: pgAssistantStore, reads: pgAssistantStartReads }) },
  // Phase 180b: one run for one delivery problem, asked for by a person. No route writes this event yet (180c).
  { eventType: LOGISTICS_ADVICE_EVENT, ai: true, retry: ASSISTANT_START_RETRY, handler: createLogisticsStartHandler() },
  // Phase 33C-3b-1: the execution of one APPROVED action proposal (re-validation, then the tool once). It calls no model, but it is paid AI work
  // a person asked for, so the emergency AI switch holds these rows too (ai: true): an approved action then waits, it is not lost.
  { eventType: PROPOSAL_APPROVED_EVENT, ai: true, retry: { maxAttempts: 3, baseSeconds: 30, capSeconds: 300 }, handler: createProposalExecuteHandler({ tx, disabledScopes: config.AI_DISABLED_SCOPES }) },
  { eventType: AGENT_RUN_EVENT_TYPE, queue: QUEUE.agentRun, ai: true, retry: { maxAttempts: AGENT_RUN_MAX_ATTEMPTS, baseSeconds: 30, capSeconds: 300 }, handler: pgAgentRunHandler({ executor: createPgToolExecutor({ tx, disabledScopes: config.AI_DISABLED_SCOPES }), disabledScopes: config.AI_DISABLED_SCOPES, gateway: aiGateway, customerChat: { reads: pgTurnReads, conversations: pgConversationsRepo, notifications: pgNotificationsRepo }, merchantAssistant: { store: pgAssistantStore, context: createShopContextProvider({ reads: pgShopContextReads }), memory: createMemoryContextProvider({ reads: pgMemoryContextReads }) } }) },
], smsSender, { billingEnforced: config.BILLING_ENFORCED === "true" }));

const aiBlocked = (): boolean => config.AI_DISABLED_SCOPES.includes("all") || config.AI_DISABLED_SCOPES.includes("shops");

// Phase 122: the read-only insight tools of the merchant assistant (sales, payments, cash on delivery, refunds, deliveries). A shop still grants each one to its assistant.
registerInsightTools(toolRegistry);
registerCashflowTools(toolRegistry);
// Phase 123: the refund candidates (read) and the refund recommendation (draft): the assistant prepares a case, a person decides. Nothing is refunded or sent.
registerRefundRecommendationTools(toolRegistry);
// Phase 180a: logistics exception tools (read, draft). Dormant: no agent, grant or run exists yet (phase 180b).
registerLogisticsExceptionTools(toolRegistry);
// Phase 130: the refund REQUEST tool (bounded write, level 2). Registered but dormant: a shop cannot grant it until phase 131 (level 2 and limits in the set-up). A person still approves the request.
registerRefundRequestTools(toolRegistry);
// Phase 134: the internal note tool (bounded write, level 2). Registered but dormant: not in the catalog of grantable tools yet (the set-up has no count limit). Never sent to the customer.
registerConversationNoteTools(toolRegistry);
// Phase 137: the ask-for-a-person tool (bounded write, level 2). The conversation waits for a team member and the assistant stops replying in it; only a person turns the assistant back on.
registerConversationHandoffTools(toolRegistry);
// Phase 138: the stock count correction tool (bounded write, level 2, a limit of units per correction). Registered but dormant: not in the catalog of grantable tools yet. Writes one ledger row; touches no reservation, order or price.
registerInventoryCorrectionTools(toolRegistry);
// Phase 141: the follow-up task tool (bounded write, level 2). Registered but dormant: not in the catalog of grantable tools yet. It only creates; a person finishes a task.
registerFollowupTools(toolRegistry);
// Phase 144: the price change tool (sensitive, level 3). It only PROPOSES; a person approves; the database function reads the price from the approved proposal. Registered but dormant: not in the catalog of grantable tools and level 3 cannot be set yet (phase 145).
registerCatalogPriceTools(toolRegistry);

const runtime = createJobRuntime({
  tx,
  ...(errorReporter ? { report: (err: unknown, tags: Parameters<typeof errorReporter.capture>[1]) => void errorReporter.capture(err, tags) } : {}),
  queue: createPgBossQueue({ connectionString: config.WORKER_DATABASE_URL, logger }),
  outbox,
  inbox,
  outboxHandlers,
  webhookHandlers,
  maintenance: createMaintenance({ platformPromptEval: { gateway: aiGateway, tasks: evalTaskFor, agentId: () => createPlatformJobRepo(tx).agentId(), aiDisabled: config.AI_DISABLED_SCOPES.includes("all") || config.AI_DISABLED_SCOPES.includes("platform") }, healthAlert: { email: emailSender, ownerEmail: config.PLATFORM_OWNER_EMAIL ?? null }, tx, repo: pgMaintenanceRepo, accountErase: { repo: pgAccountEraseRepo, authAdmin: config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY ? createSupabaseAuthAdmin({ url: config.SUPABASE_URL, serviceKey: config.SUPABASE_SERVICE_ROLE_KEY }) : null }, stock: createStockOps(pgInventoryRepo), inbox, outbox, deadLetters, keyRing, retention: { repo: pgPrivacyRepo, targets: retentionTargets }, proposals: { shopsWithStale: pgShopsWithStaleProposals, portFor: pgSweepPort }, platformReports: { repo: createPlatformJobRepo(tx), source: createRoleScopedSource(tx), store: createReportStore(tx), narrator: createNarrator({ gateway: aiGateway }), email: emailSender, ownerEmail: config.PLATFORM_OWNER_EMAIL ?? null, aiDisabled: config.AI_DISABLED_SCOPES.includes("all") || config.AI_DISABLED_SCOPES.includes("platform") }, ...(mediaStorage ? { media: { repo: pgMediaRepo, storage: mediaStorage } } : {}) }),
  logger,
  aiBlocked,
  // Phase 163: a closed or suspended shop runs no job (the AI, WhatsApp in and out, everything).
  shopRunning: pgShopRunning(tx),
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
