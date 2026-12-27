import { describe, expect, it } from "vitest";
import { ShopifyError } from "./client.js";
import { serializeShopifyTokens } from "./credentials.js";
import { createShopifyExportHandler } from "./export.js";

function setup(status: string, create: () => Promise<{ ok: true; orderId: string }>, found: string | null = null) {
  const marks: unknown[] = [];
  const calls: string[] = [];
  const q = {
    query: async (sql: string, args: unknown[] = []) => {
      if (sql.includes("from public.integration_accounts")) return { rows: [{ id: "a1", domain: "demo.myshopify.com", scopes: ["write_orders"] }] };
      if (sql.includes("from public.orders")) return { rows: [{ status: "accepted", number: "1", currency: "PKR", discount: "0", delivery: "0", tax: "0" }] };
      if (sql.includes("from public.order_items")) return { rows: [{ variant_id: "v1", quantity: 1, price: "100", external_id: "9" }] };
      if (sql.startsWith("select status from public.shopify_order_exports")) return { rows: [{ status }] };
      if (sql.startsWith("update public.shopify_order_exports")) marks.push(sql.includes("set status = 'created'") ? "created" : args[1]);
      return { rows: [] };
    },
  };
  const far = new Date(Date.now() + 86_400_000);
  const handler = createShopifyExportHandler(
    {
      app: { clientId: "c", clientSecret: "s" },
      credentials: { get: async () => serializeShopifyTokens({ accessToken: "t", refreshToken: "r", accessExpiresAt: far, refreshExpiresAt: far, scopes: [] }), put: async () => false },
      client: {
        createOrder: async () => (calls.push("create"), create()),
        findOrderByTag: async () => (calls.push("find"), found),
      } as never,
    },
    { commit: async () => (calls.push("commit"), []) },
  );
  const run = () => handler({ shopId: "s1", event: { payload: { order_id: "o1" } }, inTx: (fn: (x: typeof q) => unknown) => fn(q) } as never);
  return { run, marks, calls };
}

describe("order export", () => {
  it("creates once and turns the hold into a sale", async () => {
    const t = setup("pending", async () => ({ ok: true, orderId: "5" }));
    await t.run();
    expect(t.marks).toEqual(["sending", "created"]);
    expect(t.calls).toEqual(["create", "commit"]);
  });
  it("never sends a second time after a lost answer", async () => {
    const t = setup("sending", async () => ({ ok: true, orderId: "5" }));
    await t.run();
    expect(t.calls).toEqual(["find"]);
    expect(t.marks).toEqual(["unknown"]);
  });
  it("sends again only when Shopify surely did nothing", async () => {
    const t = setup("pending", async () => Promise.reject(new ShopifyError("throttled")));
    await expect(t.run()).rejects.toThrow();
    expect(t.marks).toEqual(["sending", "pending"]);
  });
});
