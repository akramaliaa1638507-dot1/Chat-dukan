import { describe, expect, it } from "vitest";
import { createShopifyCancelHandler } from "./cancel.js";
import { serializeShopifyTokens } from "./credentials.js";

function setup(status: string, shopifyId: string | null, ok = true) {
  const sets: string[] = [];
  const calls: string[] = [];
  const q = {
    query: async (sql: string) => {
      if (sql.startsWith("select")) return { rows: [{ status, shopify_id: shopifyId, account_id: "a1", domain: "demo.myshopify.com" }] };
      sets.push(sql);
      return { rows: [] };
    },
  };
  const far = new Date(Date.now() + 86_400_000);
  const handler = createShopifyCancelHandler({
    app: { clientId: "c", clientSecret: "s" },
    credentials: { get: async () => serializeShopifyTokens({ accessToken: "t", refreshToken: "r", accessExpiresAt: far, refreshExpiresAt: far, scopes: [] }), put: async () => false },
    client: { cancelOrder: async () => (calls.push("cancel"), ok), findOrderByTag: async () => (calls.push("find"), null) } as never,
  });
  const run = () => handler({ shopId: "s1", event: { payload: { order_id: "o1" } }, inTx: (fn: (x: typeof q) => unknown) => fn(q), outbox: { enqueue: async () => calls.push("refresh") } } as never);
  return { run, sets, calls };
}

describe("cancel in Shopify", () => {
  it("cancels a created order and reads the stock again", async () => {
    const t = setup("created", "5");
    await t.run();
    expect(t.calls).toEqual(["cancel", "refresh"]);
    expect(t.sets[0]).toContain("'cancelled'");
  });
  it("closes an order that was never sent, without calling Shopify", async () => {
    const t = setup("pending", null);
    await t.run();
    expect(t.calls).toEqual([]);
    expect(t.sets[0]).toContain("'failed'");
  });
  it("keeps a problem code when a lost order is not found", async () => {
    const t = setup("unknown", null);
    await t.run();
    expect(t.calls).toEqual(["find"]);
    expect(t.sets[0]).toContain("error_code = $2");
  });
});
