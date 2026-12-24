/**
 * Why an outgoing WhatsApp message failed (phase 22E). The worker writes a short code into `messages.failed_reason` (send.ts, status
 * reports in handler.ts): `window_closed`, `not_connected`, `no_credential`, `rejected`, `template_not_approved`, `unsupported_content`,
 * `meta_<digits>` (Meta's own error number from a status report) or `meta_error`. This file only turns that code into the key of a
 * sentence both screens translate, so web and mobile say the same thing. The code is never shown raw except Meta's number.
 */
const OWN_REASONS = [
  "window_closed",
  "not_connected",
  "no_credential",
  "rejected",
  "template_not_approved",
  "unsupported_content",
  // Telegram (phase 169): written by modules/telegram/send.ts. Own codes so the sentence does not name WhatsApp.
  "bot_blocked",
  "chat_not_found",
  "bad_token",
  "telegram_not_connected",
  "telegram_no_credential",
  "telegram_rejected",
] as const;

/**
 * Meta's error number for "the 24 hour window is over" (public guides, NOT checked against Meta's documentation: brief item 215 and 222).
 * Treated like our own `window_closed` so the merchant gets the same advice: send a template.
 */
export const META_WINDOW_ERROR = "meta_131047";

export interface FailedReasonText {
  /** A key under `conversations.failed`, for example `conversations.failed.window_closed`. */
  key: string;
  /** Interpolation values for the sentence (only `code` for Meta's own number). */
  values: { code?: string };
}

export function failedReasonText(reason: string | null | undefined): FailedReasonText {
  if (!reason) return { key: "conversations.failed.unknown", values: {} };
  if (reason === META_WINDOW_ERROR)
    return { key: "conversations.failed.window_closed", values: {} };
  if ((OWN_REASONS as readonly string[]).includes(reason))
    return { key: `conversations.failed.${reason}`, values: {} };
  const m = /^meta_([0-9]{1,8})$/.exec(reason);
  if (m?.[1]) return { key: "conversations.failed.meta", values: { code: m[1] } };
  if (reason === "meta_error") return { key: "conversations.failed.meta_unknown", values: {} };
  return { key: "conversations.failed.unknown", values: {} };
}

/** Reasons for which sending a template is the advice (the window is over). */
export function suggestsTemplate(reason: string | null | undefined): boolean {
  return reason === "window_closed" || reason === META_WINDOW_ERROR;
}
