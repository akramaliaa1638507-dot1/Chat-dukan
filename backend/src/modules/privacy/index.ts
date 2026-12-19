import { consentHandler } from "./consent-handler.js";
import { webhookEventsHandler } from "./webhook-events-handler.js";
import { customersHandler } from "./customers-handler.js";
import { ordersHandler } from "./orders-handler.js";
import { paymentsHandler } from "./payments-handler.js";
import { refundsHandler } from "./refunds-handler.js";
import { aiNotesHandler } from "./ai-notes-handler.js";
import { followupTasksHandler } from "./followup-tasks-handler.js";
import { aiRecommendationsHandler } from "./ai-recommendations-handler.js";
import { deliveriesHandler } from "./deliveries-handler.js";
import { conversationsHandler } from "./conversations-handler.js";
import { mediaHandler } from "./media-handler.js";
import { chatMediaTarget, chatMessagesTarget } from "./chat-retention.js";
import { PrivacyHandlerRegistry } from "./handlers.js";
import { retentionTargets } from "./retention.js";

export * from "./data-map.js";
export * from "./handlers.js";
export * from "./retention.js";
export * from "./service.js";
export * from "./repo.js";
export * from "./directory.js";
export { consentHandler } from "./consent-handler.js";
export { webhookEventsHandler } from "./webhook-events-handler.js";
export { customersHandler } from "./customers-handler.js";
export { conversationsHandler } from "./conversations-handler.js";
export { mediaHandler } from "./media-handler.js";
export { ordersHandler } from "./orders-handler.js";
export { paymentsHandler } from "./payments-handler.js";
export { refundsHandler } from "./refunds-handler.js";
export { aiNotesHandler } from "./ai-notes-handler.js";
export { followupTasksHandler } from "./followup-tasks-handler.js";
export { aiRecommendationsHandler } from "./ai-recommendations-handler.js";
export { deliveriesHandler } from "./deliveries-handler.js";
export { chatMediaTarget, chatMessagesTarget } from "./chat-retention.js";

/**
 * The real registry. Later phases register their holder here, next to the phase that creates the table, in this order:
 * files before rows. Phase 9 registers only the consent export.
 */
export const privacyHandlers = new PrivacyHandlerRegistry();
privacyHandlers.register(consentHandler);
// Phase 17: provider events linked to a customer. Blank the payload, keep the skeleton.
privacyHandlers.register(webhookEventsHandler);
// Phase 19: media first (it is found through the messages), then conversations and messages, then the customer itself.
privacyHandlers.register(mediaHandler);
privacyHandlers.register(conversationsHandler);
// Phase 99: orders keep their financial facts and lose the customer snapshot and the address. Registered before the customer row is anonymized.
privacyHandlers.register(ordersHandler);
// Phase 104: payments are exported with the customer's data and kept as financial records (nothing personal to blank).
privacyHandlers.register(paymentsHandler);
// Phase 111: refunds and returns are exported with the customer's data and kept as financial records (nothing personal to blank).
privacyHandlers.register(refundsHandler);
// Phase 116: deliveries are exported with the customer's data and kept as records (no personal field to blank; the address stays in the order).
privacyHandlers.register(deliveriesHandler);
// Phase 123: the refund recommendations of the AI about a customer are exported and deleted with the customer.
privacyHandlers.register(aiRecommendationsHandler);
privacyHandlers.register(aiNotesHandler);
privacyHandlers.register(followupTasksHandler);
privacyHandlers.register(customersHandler);

// Phase 19: expiry by the merchant's retention choices. The daily job that calls the sweep is documented in the phase report.
retentionTargets.register(chatMessagesTarget);
retentionTargets.register(chatMediaTarget);
