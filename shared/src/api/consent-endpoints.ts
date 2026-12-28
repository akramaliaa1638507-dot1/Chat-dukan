import { consentEntrySchema, consentPageSchema, type ConsentEntry, type ConsentPage, type RecordConsentRequest } from "../schemas/privacy.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/privacy/consents`;

export function listCustomerConsents(client: ApiClient, shopId: string, customerId: string): Promise<ConsentPage> {
  return client.get(`${base(shopId)}?customer_id=${encodeURIComponent(customerId)}&limit=100`, consentPageSchema);
}
export function recordCustomerConsent(client: ApiClient, shopId: string, body: RecordConsentRequest): Promise<ConsentEntry> {
  return client.post(base(shopId), body, consentEntrySchema);
}
