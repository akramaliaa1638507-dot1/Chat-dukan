import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { createBillingCheckoutService } from "./checkout.js";
import { createPaddleProvider } from "./paddle.js";

const ID = "33333333-3333-4333-8333-333333333333";
const tx = (sub: object | null) => {
  const q = { query: async (sql: string) => ({ rows: sql.includes("billing_offers") ? [{ plan_code: "basic", name: "Basic", limits: {}, price_ref: "pri_1" }] : sub ? [sub] : [] }) } as unknown as Queryable;
  return { inShopTx: <T>(_u: string, _s: string, fn: (q: Queryable) => Promise<T>) => fn(q), inUserTx: <T>(_u: string, fn: (q: Queryable) => Promise<T>) => fn(q) };
};
const fetchImpl = (async () => new Response(JSON.stringify({ data: { checkout: { url: "https://example.test/pay?_ptxn=txn_1" } } }), { status: 201 })) as typeof fetch;
const provider = createPaddleProvider([], { apiKey: "key_for_tests_only", environment: "sandbox", fetchImpl });

describe("billing checkout", () => {
  it("gives the provider's payment link", async () => {
    const s = createBillingCheckoutService({ tx: tx(null), provider });
    await expect(s.checkout(ID, ID, { plan_code: "basic" })).resolves.toEqual({ url: "https://example.test/pay?_ptxn=txn_1" });
  });
  it("refuses a second subscription", async () => {
    const s = createBillingCheckoutService({ tx: tx({ provider: "paddle", provider_subscription_ref: "sub_1", status: "active" }), provider });
    await expect(s.checkout(ID, ID, { plan_code: "basic" })).rejects.toMatchObject({ status: 409 });
  });
  it("says when online payment is not set up", async () => {
    const s = createBillingCheckoutService({ tx: tx(null), provider: null });
    await expect(s.offers(ID, ID)).resolves.toMatchObject({ available: false });
    await expect(s.checkout(ID, ID, { plan_code: "basic" })).rejects.toMatchObject({ status: 503 });
  });
});
