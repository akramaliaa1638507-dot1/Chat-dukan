import { normalizeShopDomain } from "./rules.js";

export interface ShopifyTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  scopes: string[];
}

export class ShopifyError extends Error {
  override readonly name = "ShopifyError";
  constructor(readonly kind: "rejected" | "unavailable" | "throttled") {
    super(`shopify ${kind}`);
  }
}

export interface ShopifyProductPage {
  currency: string;
  /** In the shape of a webhook body, so both ways go through mapProduct. */
  products: unknown[];
  /** Variant id (digits) to its sellable quantity. Untracked variants are not listed. */
  stock: Map<string, number>;
  /** Null on the last page. */
  nextAfterId: string | null;
}

export interface ShopifyClient {
  /** Cancel with restock. True when the order is cancelled, now or already. */
  cancelOrder(input: { shopDomain: string; accessToken: string; orderId: string }): Promise<boolean>;
  createOrder(input: { shopDomain: string; accessToken: string; variables: Record<string, unknown> }): Promise<{ ok: true; orderId: string } | { ok: false }>;
  /** The id (digits) of the order with this tag, or null. */
  findOrderByTag(input: { shopDomain: string; accessToken: string; tag: string }): Promise<string | null>;
  refresh(input: { shopDomain: string; clientId: string; clientSecret: string; refreshToken: string }): Promise<ShopifyTokens>;
  productPage(input: { shopDomain: string; accessToken: string; afterId: string }): Promise<ShopifyProductPage>;
  exchangeCode(input: { shopDomain: string; clientId: string; clientSecret: string; code: string }): Promise<ShopifyTokens>;
}

const TIMEOUT_MS = 15_000;
export const SHOPIFY_API_VERSION = "2026-10";
/** 4 products of 100 variants (with stock) stay under the query cost limit of one request (estimate, not yet measured). */
export const SHOPIFY_PAGE_SIZE = 4;
const PRODUCTS_QUERY = `query($search: String!) {
  shop { currencyCode }
  products(first: ${SHOPIFY_PAGE_SIZE}, sortKey: ID, query: $search) {
    pageInfo { hasNextPage }
    nodes { id title status updatedAt variants(first: 100) { pageInfo { hasNextPage } nodes { id title sku price inventoryQuantity inventoryItem { tracked } } } }
  }
}`;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});

/** Null for an answer with errors or an unexpected shape. */
export function readProductPage(body: unknown): ShopifyProductPage | null {
  const b = obj(body);
  if (b["errors"] !== undefined) return null;
  const data = obj(b["data"]);
  const currency = obj(data["shop"])["currencyCode"];
  const list = obj(data["products"]);
  const nodes = list["nodes"];
  if (typeof currency !== "string" || !Array.isArray(nodes)) return null;
  const stock = new Map<string, number>();
  const products = nodes.map((n) => {
    const p = obj(n);
    const variants = obj(p["variants"]);
    const rows = Array.isArray(variants["nodes"]) ? variants["nodes"] : [];
    for (const r of rows) {
      const v = obj(r);
      const id = typeof v["id"] === "string" ? /\/(\d{1,30})$/.exec(v["id"])?.[1] : undefined;
      if (id && obj(v["inventoryItem"])["tracked"] === true && typeof v["inventoryQuantity"] === "number") stock.set(id, v["inventoryQuantity"]);
    }
    const all = rows.map((r) => ({ admin_graphql_api_id: obj(r)["id"], title: obj(r)["title"], sku: obj(r)["sku"], price: obj(r)["price"] }));
    // More than 100 variants: one extra entry makes mapProduct refuse the product instead of cutting it.
    if (obj(variants["pageInfo"])["hasNextPage"] === true) all.push(all[0] as (typeof all)[number]);
    return { admin_graphql_api_id: p["id"], title: p["title"], status: typeof p["status"] === "string" ? p["status"].toLowerCase() : null, updated_at: p["updatedAt"], variants: all };
  });
  const last = obj(nodes[nodes.length - 1])["id"];
  const nextAfterId = obj(list["pageInfo"])["hasNextPage"] === true && typeof last === "string" ? (/\/(\d{1,30})$/.exec(last)?.[1] ?? null) : null;
  return { currency, products, stock, nextAfterId };
}

/** An answer without an expiring token and a refresh token is refused: a public app may not keep a permanent one. */
export function readTokens(body: unknown, nowMs: number): ShopifyTokens | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const { access_token, refresh_token, expires_in, refresh_token_expires_in, scope } = b;
  if (typeof access_token !== "string" || !access_token || typeof refresh_token !== "string" || !refresh_token) return null;
  if (typeof expires_in !== "number" || !(expires_in > 0) || typeof refresh_token_expires_in !== "number" || !(refresh_token_expires_in > 0) || typeof scope !== "string") return null;
  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    accessExpiresAt: new Date(nowMs + expires_in * 1000),
    refreshExpiresAt: new Date(nowMs + refresh_token_expires_in * 1000),
    scopes: scope.split(",").map((s) => s.trim()).filter(Boolean),
  };
}

const ORDER_CREATE = `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) { order { id } userErrors { field message } }
}`;
const FIND_ORDER = `query($search: String!) { orders(first: 1, query: $search) { nodes { id } } }`;
const ORDER_CANCEL = `mutation($orderId: ID!) {
  orderCancel(orderId: $orderId, reason: OTHER, restock: true, notifyCustomer: false) { orderCancelUserErrors { message } }
}`;
const ORDER_CANCELLED_AT = `query($orderId: ID!) { order(id: $orderId) { cancelledAt } }`;
const digits = (v: unknown): string | null => (typeof v === "string" ? (/\/(\d{1,30})$/.exec(v)?.[1] ?? null) : null);

export function createShopifyClient(fetchImpl: typeof fetch = fetch): ShopifyClient {
  /** The only way out: a secret or a token is sent to this host, so it is checked every time. */
  async function post(shopDomain: string, path: string, headers: Record<string, string>, body: string): Promise<unknown> {
    if (normalizeShopDomain(shopDomain) !== shopDomain) throw new ShopifyError("rejected");
    let response: Response;
    try {
      response = await fetchImpl(`https://${shopDomain}${path}`, { method: "POST", headers: { accept: "application/json", ...headers }, body, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ShopifyError("unavailable");
    }
    if (response.status === 429) throw new ShopifyError("throttled");
    if (response.status >= 500) throw new ShopifyError("unavailable");
    if (!response.ok) throw new ShopifyError("rejected");
    return response.json().catch(() => null);
  }

  async function token(shopDomain: string, fields: Record<string, string>): Promise<ShopifyTokens> {
    const body = await post(shopDomain, "/admin/oauth/access_token", { "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams(fields).toString());
    const tokens = readTokens(body, Date.now());
    if (!tokens) throw new ShopifyError("rejected");
    return tokens;
  }

  async function graphql(shopDomain: string, accessToken: string, query: string, variables: unknown): Promise<Obj> {
    const body = obj(await post(shopDomain, `/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, { "content-type": "application/json", "x-shopify-access-token": accessToken }, JSON.stringify({ query, variables })));
    if (body["errors"] !== undefined) throw new ShopifyError(JSON.stringify(body["errors"]).includes("THROTTLED") ? "throttled" : "rejected");
    return obj(body["data"]);
  }

  return {
    async cancelOrder({ shopDomain, accessToken, orderId }) {
      const variables = { orderId: `gid://shopify/Order/${orderId}` };
      const result = obj((await graphql(shopDomain, accessToken, ORDER_CANCEL, variables))["orderCancel"]);
      const errors = result["orderCancelUserErrors"];
      if (!Array.isArray(errors)) throw new ShopifyError("unavailable");
      if (errors.length === 0) return true;
      // Also the answer for an order that a lost earlier call already cancelled.
      return typeof obj((await graphql(shopDomain, accessToken, ORDER_CANCELLED_AT, variables))["order"])["cancelledAt"] === "string";
    },
    async createOrder({ shopDomain, accessToken, variables }) {
      const result = obj((await graphql(shopDomain, accessToken, ORDER_CREATE, variables))["orderCreate"]);
      const orderId = digits(obj(result["order"])["id"]);
      if (orderId) return { ok: true, orderId };
      // Only a listed user error proves that nothing was created; anything else is an unknown outcome.
      if (Array.isArray(result["userErrors"]) && result["userErrors"].length > 0) return { ok: false };
      throw new ShopifyError("unavailable");
    },
    async findOrderByTag({ shopDomain, accessToken, tag }) {
      const nodes = obj((await graphql(shopDomain, accessToken, FIND_ORDER, { search: `tag:${tag}` }))["orders"])["nodes"];
      return Array.isArray(nodes) ? digits(obj(nodes[0])["id"]) : null;
    },
    exchangeCode: ({ shopDomain, clientId, clientSecret, code }) => token(shopDomain, { client_id: clientId, client_secret: clientSecret, code, expiring: "1" }),
    refresh: ({ shopDomain, clientId, clientSecret, refreshToken }) => token(shopDomain, { client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: refreshToken }),
    async productPage({ shopDomain, accessToken, afterId }) {
      const body = await post(
        shopDomain,
        `/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
        { "content-type": "application/json", "x-shopify-access-token": accessToken },
        JSON.stringify({ query: PRODUCTS_QUERY, variables: { search: `id:>${afterId}` } }),
      );
      // A throttled query answers 200 with errors: try later.
      if (JSON.stringify(obj(body)["errors"] ?? "").includes("THROTTLED")) throw new ShopifyError("throttled");
      const page = readProductPage(body);
      if (!page) throw new ShopifyError("rejected");
      return page;
    },
  };
}
