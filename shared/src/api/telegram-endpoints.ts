import { telegramConnectionStateSchema } from "../telegram.js";
import type { ConnectTelegramRequest, TelegramConnectionState } from "../telegram.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/telegram`;

/** Merchant: this shop's Telegram bot and whether this server can connect one. Needs integrations.manage. */
export function getTelegramConnection(
  client: ApiClient,
  shopId: string,
): Promise<TelegramConnectionState> {
  return client.get(base(shopId), telegramConnectionStateSchema);
}
/** Merchant: connect the shop's own bot with its token (sent once, never returned). Needs integrations.manage. */
export function connectTelegram(
  client: ApiClient,
  shopId: string,
  body: ConnectTelegramRequest,
): Promise<TelegramConnectionState> {
  return client.post(`${base(shopId)}/connect`, body, telegramConnectionStateSchema);
}
/** Merchant: remove the shop's bot. Needs integrations.manage. */
export function disconnectTelegram(
  client: ApiClient,
  shopId: string,
): Promise<TelegramConnectionState> {
  return client.post(`${base(shopId)}/disconnect`, {}, telegramConnectionStateSchema);
}
