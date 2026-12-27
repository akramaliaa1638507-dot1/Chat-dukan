import { majorTextToMinor, PRODUCT_LIMITS, SKU_PATTERN, type ProductStatus } from "@chatdukan/shared";
import type { HmacScheme } from "../../webhooks/provider.js";

/**
 * Shopify rules (phase 183). Pure code: no database, no network, nothing wired. Every payload is untrusted data.
 * Provider facts checked on 2026-12-26 (docs/17-shopify.md); check them again before the first real connection.
 */
export const SHOPIFY_SIGNATURE: HmacScheme = {
  kind: "hmac",
  algorithm: "sha256",
  signatureHeader: "x-shopify-hmac-sha256",
  encoding: "base64",
  signed: "body",
};

/** The shop's `*.myshopify.com` host, or null. Only this form is accepted, because the backend will call it with the shop's token. */
export function normalizeShopDomain(input: string): string | null {
  const host = input.trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
  return host.length <= 100 && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host) ? host : null;
}

export type CatalogOwner = "shopify" | "chatdukan";

/** Brief 3.5. A connection in `error` still belongs to Shopify: a failed sync must not open local editing and let the two drift. */
export function catalogOwner(connectionStatus: "pending" | "connected" | "error" | "disabled" | "revoked" | null): CatalogOwner {
  return connectionStatus === "connected" || connectionStatus === "error" ? "shopify" : "chatdukan";
}

/** Deliveries come in any order. Only a strictly older copy is stale; an equal one is safe to apply again. */
export function isStale(storedUpdatedAt: Date | null, incomingUpdatedAt: Date): boolean {
  return storedUpdatedAt !== null && incomingUpdatedAt.getTime() < storedUpdatedAt.getTime();
}

export type MapIssue = "title_cut" | "variant_name_cut" | "sku_dropped" | "variant_skipped_price";
export type MapError = "bad_payload" | "unknown_status" | "too_many_variants" | "no_sellable_variant";

export interface MappedVariant {
  externalId: string;
  name: string;
  sku: string | null;
  priceMinor: number;
}

export interface MappedProduct {
  externalId: string;
  name: string;
  status: ProductStatus;
  updatedAt: Date;
  variants: MappedVariant[];
}

export type MapResult = { ok: true; product: MappedProduct; issues: MapIssue[] } | { ok: false; error: MapError };

/** `unlisted` becomes a draft: the merchant hid it from the shop, so the assistant must not offer it. */
const STATUS = new Map<unknown, ProductStatus>([
  ["active", "active"],
  ["draft", "draft"],
  ["unlisted", "draft"],
  ["archived", "archived"],
]);

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** The id is read from the text form: a large number in `id` can lose digits in JSON.parse. */
function gid(value: unknown, type: "Product" | "ProductVariant"): string | null {
  if (typeof value !== "string") return null;
  return new RegExp(`^gid://shopify/${type}/(\\d{1,30})$`).exec(value)?.[1] ?? null;
}

/** Cuts by UTF-16 length (what the API schema counts) without leaving half of a surrogate pair. */
function cut(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

/**
 * A `products/create` or `products/update` body in our terms. The payload has no currency, so the caller passes the shop's and
 * must make sure the Shopify store uses the same one. Stock is not read here.
 */
export function mapProduct(payload: unknown, currency: string): MapResult {
  const bad: MapResult = { ok: false, error: "bad_payload" };
  const p = record(payload);
  if (!p) return bad;
  const externalId = gid(p.admin_graphql_api_id, "Product");
  const title = typeof p.title === "string" ? p.title.trim() : "";
  const updatedAt = typeof p.updated_at === "string" ? new Date(p.updated_at) : null;
  if (!externalId || !title || !updatedAt || Number.isNaN(updatedAt.getTime()) || !Array.isArray(p.variants)) return bad;
  const status = STATUS.get(p.status);
  if (!status) return { ok: false, error: "unknown_status" };
  // Refused, not cut: a product with some variants missing would answer customers wrongly.
  if (p.variants.length > PRODUCT_LIMITS.maxVariantsPerProduct) return { ok: false, error: "too_many_variants" };

  const issues = new Set<MapIssue>();
  const variants: MappedVariant[] = [];
  const skus = new Set<string>();
  for (const raw of p.variants) {
    const v = record(raw);
    const id = v && gid(v.admin_graphql_api_id, "ProductVariant");
    if (!v || !id || typeof v.price !== "string" || typeof v.title !== "string") return bad;
    const priceMinor = majorTextToMinor(v.price, currency);
    if (priceMinor === null || priceMinor > PRODUCT_LIMITS.maxPriceMinor) {
      issues.add("variant_skipped_price");
      continue;
    }
    let sku: string | null = typeof v.sku === "string" && v.sku !== "" ? v.sku : null;
    if (sku !== null && (!SKU_PATTERN.test(sku) || skus.has(sku.toLowerCase()))) {
      issues.add("sku_dropped");
      sku = null;
    }
    if (sku !== null) skus.add(sku.toLowerCase());
    // Shopify names the only variant of a simple product "Default Title".
    const full = v.title.trim() === "" || v.title === "Default Title" ? title : v.title.trim();
    const name = cut(full, 120);
    if (name !== full) issues.add("variant_name_cut");
    variants.push({ externalId: id, name, sku, priceMinor });
  }
  if (variants.length === 0) return { ok: false, error: "no_sellable_variant" };
  const name = cut(title, 200);
  if (name !== title) issues.add("title_cut");
  return { ok: true, product: { externalId, name, status, updatedAt, variants }, issues: [...issues] };
}
