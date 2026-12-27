import { woocommerceConnectionStateSchema, woocommerceOrdersSchema } from "../woocommerce.js";
import type { WooCommerceConnectRequest, WooCommerceConnectionState, WooCommerceOrders } from "../woocommerce.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/woocommerce`;

/** Merchant: this shop's WooCommerce store. Needs integrations.manage. No answer has a key. */
export function getWooCommerceConnection(client: ApiClient, shopId: string): Promise<WooCommerceConnectionState> {
  return client.get(base(shopId), woocommerceConnectionStateSchema);
}
export function connectWooCommerce(client: ApiClient, shopId: string, input: WooCommerceConnectRequest): Promise<WooCommerceConnectionState> {
  return client.post(`${base(shopId)}/connect`, input, woocommerceConnectionStateSchema);
}
export function disconnectWooCommerce(client: ApiClient, shopId: string): Promise<WooCommerceConnectionState> {
  return client.post(`${base(shopId)}/disconnect`, {}, woocommerceConnectionStateSchema);
}
export function getWooCommerceOrders(client: ApiClient, shopId: string): Promise<WooCommerceOrders> {
  return client.get(`${base(shopId)}/orders`, woocommerceOrdersSchema);
}
