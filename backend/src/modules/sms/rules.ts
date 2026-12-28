/** Pure rules for send-only order SMS (phase 212, docs/21). Wired in phase 216 (handler.ts). */
export type SmsEvent = "accepted" | "out_for_delivery" | "delivered" | "cancelled";
export type SmsLanguage = "en" | "ur";

const TEXT: Record<SmsLanguage, Record<SmsEvent, string>> = {
  en: { accepted: "was accepted", out_for_delivery: "is out for delivery", delivered: "was delivered", cancelled: "was cancelled" },
  ur: { accepted: "منظور ہو گیا ہے", out_for_delivery: "ڈیلیوری کے لیے نکل گیا ہے", delivered: "پہنچا دیا گیا ہے", cancelled: "منسوخ ہو گیا ہے" },
};
const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€\f";

/** Billable parts (an estimate: a two-unit character on a part boundary can add one). */
export function smsSegments(text: string): number {
  const chars = [...text];
  const gsm = chars.every((c) => GSM.includes(c) || GSM_EXTENDED.includes(c));
  const length = gsm ? chars.reduce((n, c) => n + (GSM_EXTENDED.includes(c) ? 2 : 1), 0) : text.length;
  const [single, multi] = gsm ? [160, 153] : [70, 67];
  return length === 0 ? 0 : length <= single ? 1 : Math.ceil(length / multi);
}

/** Pakistani mobile numbers only, in E.164. Anything else is not sent. */
export const isSendableNumber = (e164: string): boolean => /^\+923\d{9}$/.test(e164);

/**
 * The shop name is merchant text sent under OUR sender name, so it must not carry a link or a phone number.
 * Only letters, digits, spaces and & ' - are kept (no dot, slash or colon), at most 30 characters.
 */
export function safeShopName(name: string): string | null {
  const clean = name.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} &'-]/gu, " ").replace(/\p{N}[\p{N} -]{5,}\p{N}/gu, " ").replace(/\s+/g, " ").trim();
  return [...clean].slice(0, 30).join("").trim() || null;
}

/** No amounts, items, names or addresses: an SMS can reach a wrong or shared phone. */
export function orderSms(input: { shopName: string; orderRef: string; event: SmsEvent; language: SmsLanguage }): string | null {
  const shop = safeShopName(input.shopName);
  if (!shop || !/^[A-Za-z0-9-]{1,20}$/.test(input.orderRef)) return null;
  const status = TEXT[input.language][input.event];
  return input.language === "ur" ? `${shop}: آپ کا آرڈر ${input.orderRef} ${status}۔` : `${shop}: your order ${input.orderRef} ${status}.`;
}
