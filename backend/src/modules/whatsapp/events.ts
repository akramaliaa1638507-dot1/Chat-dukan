/** The outbox event that asks the worker to send one stored reply on WhatsApp (phase 22C). Its payload is `{ messageId }`: an id, never the text. */
export const WHATSAPP_SEND_EVENT = "whatsapp.send";
