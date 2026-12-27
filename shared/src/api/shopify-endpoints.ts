import { shopifyConnectionStateSchema, shopifyOrdersSchema, shopifyStartResponseSchema } from "../shopify.js";
import type { ShopifyConnectionState, ShopifyOrders } from "../shopify.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/shopify`;

/** Merchant: this shop's Shopify store and whether this server can connect one. Needs integrations.manage. */
export function getShopifyConnection(client: ApiClient, shopId: string): Promise<ShopifyConnectionState> {
  return client.get(base(shopId), shopifyConnectionStateSchema);
}
/** `query` is the signed query string of the page address, unchanged. Answers the Shopify permission address. */
export function startShopifyConnection(client: ApiClient, shopId: string, query: string): Promise<{ authorize_url: string }> {
  return client.post(`${base(shopId)}/start`, { query }, shopifyStartResponseSchema);
}
export function completeShopifyConnection(client: ApiClient, shopId: string, query: string): Promise<ShopifyConnectionState> {
  return client.post(`${base(shopId)}/complete`, { query }, shopifyConnectionStateSchema);
}
export function disconnectShopify(client: ApiClient, shopId: string): Promise<ShopifyConnectionState> {
  return client.post(`${base(shopId)}/disconnect`, {}, shopifyConnectionStateSchema);
}
export function getShopifyOrders(client: ApiClient, shopId: string): Promise<ShopifyOrders> {
  return client.get(`${base(shopId)}/orders`, shopifyOrdersSchema);
}
