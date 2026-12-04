/** Outbox event of phase 23-1: a customer's message was stored. The payload carries ids only. */
export const NOTIFY_MESSAGE_EVENT = "notification.message_received";
/** Outbox event of phase 23-3: send one stored notification outside the app (email, phone push). The payload carries the notification id only. */
export const DELIVER_NOTIFICATION_EVENT = "notification.deliver";
