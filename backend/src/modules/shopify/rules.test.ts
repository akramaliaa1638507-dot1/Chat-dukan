import { describe, expect, it } from "vitest";
import { signForTest, verifyWebhook } from "../../webhooks/signature.js";
import { catalogOwner, isStale, mapProduct, normalizeShopDomain, SHOPIFY_SIGNATURE } from "./rules.js";

const variant = (over: Record<string, unknown> = {}) => ({
  admin_graphql_api_id: "gid://shopify/ProductVariant/11",
  title: "Default Title",
  price: "1500.00",
  sku: "TEE-1",
  ...over,
});
const product = (over: Record<string, unknown> = {}) => ({
  admin_graphql_api_id: "gid://shopify/Product/900719925474099312",
  title: "Tee",
  status: "active",
  updated_at: "2026-12-26T10:00:00+05:00",
  variants: [variant()],
  ...over,
});

describe("shop domain", () => {
  it("accepts the myshopify host only", () => {
    expect(normalizeShopDomain(" https://My-Shop.myshopify.com/ ")).toBe("my-shop.myshopify.com");
    for (const bad of ["myshop.com", "a.myshopify.com.evil.com", "evil.com/a.myshopify.com", "a.myshopify.com:8080", "a@b.myshopify.com", "http://a.myshopify.com"]) {
      expect(normalizeShopDomain(bad)).toBeNull();
    }
  });
});

describe("webhook signature", () => {
  it("passes the right secret and refuses a changed body", () => {
    const headers = { "x-shopify-hmac-sha256": signForTest(SHOPIFY_SIGNATURE, "secret", "{}") };
    const secrets = [Buffer.from("secret")];
    expect(verifyWebhook(SHOPIFY_SIGNATURE, secrets, Buffer.from("{}"), headers, 0)).toEqual({ ok: true });
    expect(verifyWebhook(SHOPIFY_SIGNATURE, secrets, Buffer.from("{ }"), headers, 0)).toEqual({ ok: false, reason: "bad_signature" });
  });
});

describe("source of truth and order of deliveries", () => {
  it("keeps Shopify the owner while a connection has an error", () => {
    expect(catalogOwner("connected")).toBe("shopify");
    expect(catalogOwner("error")).toBe("shopify");
    for (const s of ["pending", "disabled", "revoked", null] as const) expect(catalogOwner(s)).toBe("chatdukan");
  });

  it("calls only an older copy stale", () => {
    const at = new Date("2026-12-26T10:00:00Z");
    expect(isStale(null, at)).toBe(false);
    expect(isStale(at, at)).toBe(false);
    expect(isStale(at, new Date(at.getTime() - 1))).toBe(true);
  });
});

describe("product mapping", () => {
  it("maps a simple product and keeps every digit of the id", () => {
    const r = mapProduct(product(), "PKR");
    expect(r).toEqual({
      ok: true,
      issues: [],
      product: {
        externalId: "900719925474099312",
        name: "Tee",
        status: "active",
        updatedAt: new Date("2026-12-26T05:00:00Z"),
        variants: [{ externalId: "11", name: "Tee", sku: "TEE-1", priceMinor: 150000 }],
      },
    });
  });

  it("drops a bad or repeated SKU, skips a free variant and says so", () => {
    const r = mapProduct(product({ variants: [variant({ sku: "has space" }), variant({ sku: "A" }), variant({ sku: "a" }), variant({ price: "0.00" })] }), "PKR");
    expect(r.ok && r.product.variants.map((v) => v.sku)).toEqual([null, "A", null]);
    expect(r.ok && r.issues).toEqual(["sku_dropped", "variant_skipped_price"]);
  });

  it("cuts long names", () => {
    const r = mapProduct(product({ title: "x".repeat(255) }), "PKR");
    expect(r.ok && r.product.name.length).toBe(200);
    expect(r.ok && r.issues).toEqual(["variant_name_cut", "title_cut"]);
  });

  it("refuses what it cannot map whole", () => {
    expect(mapProduct(null, "PKR")).toEqual({ ok: false, error: "bad_payload" });
    expect(mapProduct(product({ admin_graphql_api_id: 5 }), "PKR")).toEqual({ ok: false, error: "bad_payload" });
    expect(mapProduct(product({ status: "new_thing" }), "PKR")).toEqual({ ok: false, error: "unknown_status" });
    expect(mapProduct(product({ variants: Array.from({ length: 101 }, () => variant()) }), "PKR")).toEqual({ ok: false, error: "too_many_variants" });
    expect(mapProduct(product({ variants: [variant({ price: "0" })] }), "PKR")).toEqual({ ok: false, error: "no_sellable_variant" });
  });
});
