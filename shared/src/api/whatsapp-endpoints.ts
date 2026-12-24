import { whatsAppConnectionStateSchema } from "../schemas/whatsapp.js";
import type { ConnectWhatsAppRequest, WhatsAppConnectionState } from "../schemas/whatsapp.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/whatsapp`;

/** Merchant: the connected WhatsApp numbers and what the browser needs to connect one. Needs integrations.manage. */
export function getWhatsAppConnection(
  client: ApiClient,
  shopId: string,
): Promise<WhatsAppConnectionState> {
  return client.get(base(shopId), whatsAppConnectionStateSchema);
}

/** Merchant: finish the Meta sign-up with the code and ids the browser received. Needs integrations.manage. */
export function connectWhatsApp(
  client: ApiClient,
  shopId: string,
  body: ConnectWhatsAppRequest,
): Promise<WhatsAppConnectionState> {
  return client.post(`${base(shopId)}/connect`, body, whatsAppConnectionStateSchema);
}
