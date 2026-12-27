import { WOO_ORDER_META } from "./order-export.js";
import type { SafeGet, SafeResponse } from "./safe-http.js";

export class WooCommerceError extends Error {
  override readonly name = "WooCommerceError";
  constructor(readonly kind: "rejected" | "unavailable") {
    super(`woocommerce ${kind}`);
  }
}

export interface WooKeys {
  consumerKey: string;
  consumerSecret: string;
}

/** 5 products a page: each variable product costs one more call, and a job has one minute. */
export const WOO_PAGE_SIZE = 5;
const PRODUCT_FIELDS = "id,name,status,type,price,sku,date_modified_gmt,manage_stock,stock_quantity";
const VARIATION_FIELDS = "id,price,sku,attributes,manage_stock,stock_quantity";

export interface WooProductPage {
  products: { product: unknown; variations: unknown[] }[];
}

export interface WooCommerceClient {
  /** Answers the store's order id. */
  createOrder(storeUrl: string, keys: WooKeys, body: Record<string, unknown>): Promise<string>;
  /** The order that carries our id, among the orders made since then. */
  findOrder(storeUrl: string, keys: WooKeys, chatdukanOrderId: string, since: Date): Promise<string | null>;
  cancelOrder(storeUrl: string, keys: WooKeys, id: string): Promise<void>;
  /** One product with its variations; a variation id gives its parent. Null when the store no longer has it. */
  product(storeUrl: string, keys: WooKeys, id: number): Promise<WooProductPage["products"][number] | null>;
  replaceWebhooks(storeUrl: string, keys: WooKeys, hooks: { deliveryUrl: string; secret: string; topics: readonly string[] }): Promise<void>;
  /** Page numbers start at 1. A page with fewer than WOO_PAGE_SIZE products is the last. */
  productPage(storeUrl: string, keys: WooKeys, page: number): Promise<WooProductPage>;
  /** Checks that the keys can read products and answers the store's currency code. */
  verify(storeUrl: string, keys: WooKeys): Promise<{ currency: string }>;
}

export function createWooCommerceClient(get: SafeGet): WooCommerceClient {
  async function read(storeUrl: string, path: string, keys: WooKeys, send?: { method: "POST" | "DELETE"; body?: string }): Promise<unknown> {
    const basic = Buffer.from(`${keys.consumerKey}:${keys.consumerSecret}`).toString("base64");
    let res: SafeResponse;
    try {
      res = await get(`${storeUrl}/wp-json/wc/v3/${path}`, { authorization: `Basic ${basic}`, accept: "application/json" }, send);
    } catch {
      throw new WooCommerceError("unavailable");
    }
    if (res.status === 429 || res.status >= 500) throw new WooCommerceError("unavailable");
    if (res.status === 404) return null;
    if (res.status !== 200 && res.status !== 201) throw new WooCommerceError("rejected");
    try {
      return JSON.parse(res.body);
    } catch {
      throw new WooCommerceError("rejected");
    }
  }
  async function list(storeUrl: string, path: string, keys: WooKeys): Promise<unknown[]> {
    const body = await read(storeUrl, path, keys);
    if (!Array.isArray(body)) throw new WooCommerceError("rejected");
    return body;
  }
  async function withVariations(storeUrl: string, keys: WooKeys, product: unknown): Promise<WooProductPage["products"][number]> {
    const p = typeof product === "object" && product !== null ? (product as { id?: unknown; type?: unknown }) : {};
    let variations: unknown[] = [];
    if (p.type === "variable" && Number.isSafeInteger(p.id)) {
      const path = `products/${p.id as number}/variations?per_page=100&_fields=${VARIATION_FIELDS}`;
      variations = await list(storeUrl, path, keys);
      // A full page may have more: one more entry makes the mapping refuse the product instead of cutting it.
      if (variations.length === 100) variations = [...variations, ...(await list(storeUrl, `${path}&page=2`, keys))];
    }
    return { product, variations };
  }
  return {
    async createOrder(storeUrl, keys, body) {
      const made = (await read(storeUrl, "orders", keys, { method: "POST", body: JSON.stringify(body) })) as { id?: unknown } | null;
      if (made === null) throw new WooCommerceError("rejected");
      // An answer without an id is an unknown outcome, not a refusal.
      if (!Number.isSafeInteger(made.id)) throw new WooCommerceError("unavailable");
      return String(made.id);
    },
    async findOrder(storeUrl, keys, chatdukanOrderId, since) {
      const after = new Date(since.getTime() - 60_000).toISOString().slice(0, 19);
      for (let page = 1; page <= 10; page += 1) {
        const rows = await list(storeUrl, `orders?per_page=20&page=${page}&after=${after}&dates_are_gmt=true&orderby=date&order=asc&_fields=id,meta_data`, keys);
        for (const row of rows) {
          const o = (row ?? {}) as { id?: unknown; meta_data?: unknown };
          const meta = Array.isArray(o.meta_data) ? (o.meta_data as { key?: unknown; value?: unknown }[]) : [];
          if (Number.isSafeInteger(o.id) && meta.some((m) => m?.key === WOO_ORDER_META && m.value === chatdukanOrderId)) return String(o.id);
        }
        if (rows.length < 20) break;
      }
      return null;
    },
    async cancelOrder(storeUrl, keys, id) {
      if (!/^\d{1,30}$/.test(id)) throw new WooCommerceError("rejected");
      const done = await read(storeUrl, `orders/${id}`, keys, { method: "POST", body: JSON.stringify({ status: "cancelled" }) });
      if (done === null) throw new WooCommerceError("rejected");
    },
    async productPage(storeUrl, keys, page) {
      const rows = await list(storeUrl, `products?per_page=${WOO_PAGE_SIZE}&page=${page}&orderby=id&order=asc&_fields=${PRODUCT_FIELDS}`, keys);
      const products = [];
      for (const product of rows) products.push(await withVariations(storeUrl, keys, product));
      return { products };
    },
    async product(storeUrl, keys, id) {
      let product = await read(storeUrl, `products/${id}?_fields=${PRODUCT_FIELDS},parent_id`, keys);
      const p = (product ?? {}) as { type?: unknown; parent_id?: unknown };
      if (p.type === "variation" && Number.isSafeInteger(p.parent_id)) product = await read(storeUrl, `products/${p.parent_id as number}?_fields=${PRODUCT_FIELDS}`, keys);
      return product === null ? null : withVariations(storeUrl, keys, product);
    },
    async replaceWebhooks(storeUrl, keys, { deliveryUrl, secret, topics }) {
      for (const hook of await list(storeUrl, "webhooks?per_page=100&_fields=id,delivery_url", keys)) {
        const h = (hook ?? {}) as { id?: unknown; delivery_url?: unknown };
        if (h.delivery_url === deliveryUrl && Number.isSafeInteger(h.id)) await read(storeUrl, `webhooks/${h.id as number}?force=true`, keys, { method: "DELETE" });
      }
      for (const topic of topics) {
        const made = await read(storeUrl, "webhooks", keys, { method: "POST", body: JSON.stringify({ name: `ChatDukan ${topic}`, topic, delivery_url: deliveryUrl, secret, status: "active" }) });
        if (made === null) throw new WooCommerceError("rejected");
      }
    },
    async verify(storeUrl, keys) {
      if (!Array.isArray(await read(storeUrl, "products?per_page=1", keys))) throw new WooCommerceError("rejected");
      const code = (await read(storeUrl, "data/currencies/current", keys)) as { code?: unknown } | null;
      if (typeof code?.code !== "string") throw new WooCommerceError("rejected");
      return { currency: code.code };
    },
  };
}
