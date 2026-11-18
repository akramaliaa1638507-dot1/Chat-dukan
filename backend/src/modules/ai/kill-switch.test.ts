import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { envBlocks, isAiBlocked } from "./kill-switch.js";

const SHOP = "11111111-1111-4111-8111-111111111111";

function db(answer: () => Promise<unknown[]>) {
  const calls: { text: string; values: unknown[] }[] = [];
  const q: Queryable = {
    query: async (text, values) => {
      calls.push({ text, values: values ?? [] });
      return { rows: (await answer()) as never[], rowCount: 1 };
    },
  };
  return { q, calls };
}

describe("envBlocks", () => {
  it("all blocks everything, shops and platform block their own scope only", () => {
    expect(envBlocks(["all"], "shop")).toBe(true);
    expect(envBlocks(["all"], "platform")).toBe(true);
    expect(envBlocks(["shops"], "shop")).toBe(true);
    expect(envBlocks(["shops"], "platform")).toBe(false);
    expect(envBlocks(["platform"], "platform")).toBe(true);
    expect(envBlocks(["platform"], "shop")).toBe(false);
    expect(envBlocks([], "shop")).toBe(false);
  });
});

describe("isAiBlocked (fails closed)", () => {
  const shopTarget = {
    scope: "shop" as const,
    shopId: SHOP,
    agentKind: "merchant_assistant" as const,
    toolKey: "shop.sales_summary",
  };

  it("asks the database for a shop run and passes the answer through", async () => {
    const open = db(() => Promise.resolve([{ blocked: false }]));
    expect(await isAiBlocked(open.q, [], shopTarget)).toBe(false);
    expect(open.calls[0]!.values).toEqual([SHOP, "merchant_assistant", "shop.sales_summary"]);
    const closed = db(() => Promise.resolve([{ blocked: true }]));
    expect(await isAiBlocked(closed.q, [], shopTarget)).toBe(true);
  });

  it("the environment switch wins and the database is not even asked", async () => {
    const d = db(() => Promise.resolve([{ blocked: false }]));
    expect(await isAiBlocked(d.q, ["all"], shopTarget)).toBe(true);
    expect(await isAiBlocked(d.q, ["shops"], shopTarget)).toBe(true);
    expect(d.calls).toHaveLength(0);
  });

  it("blocks on a database error, an empty answer or an odd answer", async () => {
    expect(await isAiBlocked(db(() => Promise.reject(new Error("down"))).q, [], shopTarget)).toBe(
      true,
    );
    expect(await isAiBlocked(db(() => Promise.resolve([])).q, [], shopTarget)).toBe(true);
    expect(
      await isAiBlocked(db(() => Promise.resolve([{ blocked: null }])).q, [], shopTarget),
    ).toBe(true);
    expect(
      await isAiBlocked(db(() => Promise.resolve([{ blocked: "no" }])).q, [], shopTarget),
    ).toBe(true);
  });

  it("blocks a shop run without a shop id, and sends no shop for a platform run", async () => {
    const d = db(() => Promise.resolve([{ blocked: false }]));
    expect(await isAiBlocked(d.q, [], { ...shopTarget, shopId: null })).toBe(true);
    expect(d.calls).toHaveLength(0);
    expect(
      await isAiBlocked(d.q, [], {
        scope: "platform",
        shopId: SHOP,
        agentKind: "company_assistant",
      }),
    ).toBe(false);
    expect(d.calls[0]!.values).toEqual([null, "company_assistant", null]);
  });
});
