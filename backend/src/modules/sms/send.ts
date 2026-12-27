import { isSendableNumber, orderSms, smsSegments, type SmsEvent, type SmsLanguage } from "./rules.js";

/** The first provider adapter is twilio.ts (phase 215). */
export interface SmsSender {
  send(to: string, text: string): Promise<void>;
}
export interface SmsStore {
  /** False when this order and event were already claimed. */
  claim(segments: number): Promise<boolean>;
  finish(status: "sent" | "failed"): Promise<void>;
}
export type SmsRequest = {
  settings: { enabled: boolean; language: SmsLanguage; approvedAt: unknown } | null;
  consented: boolean;
  phone: string | null;
  shopName: string;
  orderRef: string;
  event: SmsEvent;
};

/**
 * At most once: the claim comes first and a failed or unclear send is NOT retried, because a retry can bill and text twice.
 * Call `claim` and `finish` in their own transactions, never around `send`.
 */
export async function sendOrderSms(req: SmsRequest, store: SmsStore, sender: SmsSender): Promise<"sent" | "failed" | "skipped"> {
  const { settings, phone } = req;
  if (!settings?.enabled || !settings.approvedAt || !req.consented || !phone || !isSendableNumber(phone)) return "skipped";
  const text = orderSms({ shopName: req.shopName, orderRef: req.orderRef, event: req.event, language: settings.language });
  if (!text || !(await store.claim(smsSegments(text)))) return "skipped";
  try {
    await sender.send(phone, text);
  } catch {
    await store.finish("failed");
    return "failed";
  }
  await store.finish("sent");
  return "sent";
}
