import { consentHandler } from "./consent-handler.js";
import { webhookEventsHandler } from "./webhook-events-handler.js";
import { customersHandler } from "./customers-handler.js";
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
privacyHandlers.register(customersHandler);

// Phase 19: expiry by the merchant's retention choices. The daily job that calls the sweep is documented in the phase report.
retentionTargets.register(chatMessagesTarget);
retentionTargets.register(chatMediaTarget);
