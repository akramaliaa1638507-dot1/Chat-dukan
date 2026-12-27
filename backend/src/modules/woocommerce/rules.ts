import { majorTextToMinor, PRODUCT_LIMITS, SKU_PATTERN, type ProductStatus } from "@chatdukan/shared";
import type { HmacScheme } from "../../webhooks/provider.js";
import type { MapError, MapIssue, MappedProduct, MappedVariant } from "../shopify/rules.js";

/**
 * WooCommerce rules (phase 193). Pure code: no database, no network, nothing wired. Every payload is untrusted data.
 * Provider facts checked on 2026-12-26 (docs/18-woocommerce.md).
 */
export const WOOCOMMERCE_SIGNATURE: HmacScheme = {
  kind: "hmac",
  algorithm: "sha256",
  signatureHeader: "x-wc-webhook-signature",
  encoding: "base64",
  signed: "body",
};

/**
 * The store's address as `https://host[/folder]`, or null. The server will call it, so only a public looking name is accepted:
 * no IP, port, user, query or local name. This is NOT enough alone: the caller must also refuse private DNS answers.
 */
export function normalizeStoreUrl(input: string): string | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 200 || /[\s\\]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return null;
  const host = url.hostname;
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) return null;
  if (/\.(local|localhost|internal|lan|home|arpa)$/.test(host)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  return /^(\/[A-Za-z0-9._~-]+)*$/.test(path) ? `https://${host}${path}` : null;
}

export type WooMapResult = { ok: true; product: MappedProduct; issues: MapIssue[] } | { ok: false; error: MapError | "unsupported_type" };

const STATUS = new Map<unknown, ProductStatus>([
  ["publish", "active"],
  ["draft", "draft"],
  ["pending", "draft"],
  ["private", "draft"],
  ["trash", "archived"],
]);

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const idText = (v: unknown): string | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? String(v) : null);
const cut = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd());

/**
 * A REST v3 product (also the webhook body). A `variable` product keeps its variations at another address, so the caller
 * passes them. The payload has no currency. Stock is not read here.
 */
export function mapWooProduct(payload: unknown, variations: readonly unknown[], currency: string): WooMapResult {
  const bad: WooMapResult = { ok: false, error: "bad_payload" };
  const p = record(payload);
  if (!p) return bad;
  const externalId = idText(p["id"]);
  const title = typeof p["name"] === "string" ? p["name"].trim() : "";
  // `date_modified_gmt` comes without a zone; it is UTC.
  const stamp = p["date_modified_gmt"];
  const updatedAt = typeof stamp === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(stamp) ? new Date(`${stamp}Z`) : null;
  if (!externalId || !title || !updatedAt || Number.isNaN(updatedAt.getTime())) return bad;
  const status = STATUS.get(p["status"]);
  if (!status) return { ok: false, error: "unknown_status" };
  if (p["type"] !== "simple" && p["type"] !== "variable") return { ok: false, error: "unsupported_type" };
  const rows: readonly unknown[] = p["type"] === "variable" ? variations : [p];
  if (rows.length > PRODUCT_LIMITS.maxVariantsPerProduct) return { ok: false, error: "too_many_variants" };

  const issues = new Set<MapIssue>();
  const variants: MappedVariant[] = [];
  const skus = new Set<string>();
  for (const raw of rows) {
    const v = record(raw);
    const id = v && idText(v["id"]);
    if (!v || !id || typeof v["price"] !== "string") return bad;
    const priceMinor = majorTextToMinor(v["price"], currency);
    if (priceMinor === null || priceMinor > PRODUCT_LIMITS.maxPriceMinor) {
      issues.add("variant_skipped_price");
      continue;
    }
    let sku: string | null = typeof v["sku"] === "string" && v["sku"] !== "" ? v["sku"] : null;
    if (sku !== null && (!SKU_PATTERN.test(sku) || skus.has(sku.toLowerCase()))) {
      issues.add("sku_dropped");
      sku = null;
    }
    if (sku !== null) skus.add(sku.toLowerCase());
    const options = Array.isArray(v["attributes"]) && p["type"] === "variable" ? v["attributes"].map((a) => record(a)?.["option"]).filter((o): o is string => typeof o === "string" && o.trim() !== "") : [];
    const full = options.length > 0 ? options.join(" / ") : title;
    const name = cut(full, 120);
    if (name !== full) issues.add("variant_name_cut");
    variants.push({ externalId: id, name, sku, priceMinor });
  }
  if (variants.length === 0) return { ok: false, error: "no_sellable_variant" };
  const name = cut(title, 200);
  if (name !== title) issues.add("title_cut");
  return { ok: true, product: { externalId, name, status, updatedAt, variants }, issues: [...issues] };
}
