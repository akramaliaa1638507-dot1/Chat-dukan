/** The outbox event that sends one stored reply on a Telegram conversation (phase 168, docs/14). It carries the message id only, never the text. */
export const TELEGRAM_SEND_EVENT = "telegram.send";
