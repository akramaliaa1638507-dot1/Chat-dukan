import { emailAddressStateSchema, type EmailAddressState } from "../schemas/email.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/email-address`;

export function getEmailAddress(client: ApiClient, shopId: string): Promise<EmailAddressState> {
  return client.get(base(shopId), emailAddressStateSchema);
}
export function createEmailAddress(client: ApiClient, shopId: string, localPart: string): Promise<EmailAddressState> {
  return client.post(base(shopId), { local_part: localPart }, emailAddressStateSchema);
}
