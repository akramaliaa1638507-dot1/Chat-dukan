import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import {
  createCatalogPriceTools,
  priceChangeFailure,
  registerCatalogPriceTools,
} from "./catalog-prices.js";
import type { PriceChangesRepo } from "./catalog-prices.js";
import { ToolFailure } from "./executor.js";
import { ToolRegistry } from "./registry.js";

// Phase 144: the price change tool with an in-memory stand-in for the database function of migration 58 (its rules are tested in supabase/tests/ai_price_change.sql, not run yet).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VAR = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const PROPOSAL_KEY = "proposal:ffffffff-ffff-4fff-8fff-ffffffffff01";
const q = { query: async () => ({ rows: [] as never[], rowCount: 0 }) } as Queryable;
const ctx = {
  q,
  shopId: SHOP,
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: PROPOSAL_KEY,
  limits: {},
};

function make(opts: { fail?: unknown } = {}) {
  const calls: Parameters<PriceChangesRepo["apply"]>[1][] = [];
  const repo: PriceChangesRepo = {
    apply: async (_q, i) => {
      calls.push(i);
      if (opts.fail) throw opts.fail;
      return { variantId: VAR, oldPriceMinor: 250000, newPriceMinor: 220000, changed: true };
    },
  };
  return { tool: createCatalogPriceTools({ repo })[0]!, calls };
}
const reason = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ToolFailure ? e.message : "other";
  }
};

describe("catalog.price_change", () => {
  it("is a sensitive tool with no limits that needs catalog.write", () => {
    const { tool } = make();
    expect(tool).toMatchObject({
      key: "catalog.price_change",
      riskClass: "sensitive",
      requiredPermission: "catalog.write",
      scope: "shop",
      idempotency: "run_and_call_index",
    });
    expect([...tool.limits]).toEqual([]);
  });
  it("the registry accepts it (a sensitive tool needs summarize, an input of ids and numbers, and a proposable key and permission)", () => {
    const registry = new ToolRegistry();
    registerCatalogPriceTools(registry, {
      apply: async () => ({ variantId: VAR, oldPriceMinor: 1, newPriceMinor: 2, changed: true }),
    });
    expect(registry.get("catalog.price_change")?.riskClass).toBe("sensitive");
  });
  it("the line a person reads is written from the validated input only: the variant id and the price", () => {
    const { tool } = make();
    expect(tool.summarize?.({ variant_id: VAR, new_price_minor: 220000 })).toBe(
      `Change the price of variant ${VAR} to 220000 (minor units of the shop currency)`,
    );
    expect(() =>
      tool.summarize?.({ variant_id: VAR, new_price_minor: 220000, note: "x" }),
    ).toThrow();
    expect(() => tool.summarize?.({ variant_id: VAR, new_price_minor: 0 })).toThrow();
  });
  it("the input is a variant id and a whole price from 1 to 1,000,000,000: nothing else, no free text", () => {
    const { tool } = make();
    const ok = { variant_id: VAR, new_price_minor: 1000 };
    expect(tool.inputSchema.safeParse(ok).success).toBe(true);
    expect(
      tool.inputSchema.safeParse({ variant_id: VAR, new_price_minor: 1_000_000_000 }).success,
    ).toBe(true);
    for (const bad of [
      { variant_id: VAR },
      { new_price_minor: 5 },
      { ...ok, new_price_minor: 0 },
      { ...ok, new_price_minor: -5 },
      { ...ok, new_price_minor: 1.5 },
      { ...ok, new_price_minor: 1_000_000_001 },
      { ...ok, new_price_minor: "10" },
      { ...ok, variant_id: "nope" },
      { ...ok, reason: "sale" },
      { ...ok, shop_id: SHOP },
      { ...ok, name: "Shirt" },
    ]) {
      expect(tool.inputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it("execute passes only the effect key and the agent and run of the call: the price is NOT passed, the database reads it from the approved proposal", async () => {
    const { tool, calls } = make();
    expect(
      await (tool.execute as NonNullable<typeof tool.execute>)(ctx, {
        variant_id: VAR,
        new_price_minor: 220000,
      }),
    ).toEqual({ variant_id: VAR, old_price_minor: 250000, new_price_minor: 220000, changed: true });
    expect(calls).toEqual([{ effectKey: PROPOSAL_KEY, agentId: "agent-1", runId: "run-1" }]);
    expect(JSON.stringify(calls)).not.toContain("220000");
  });
  it("turns the refusals of the database into short readable reasons", async () => {
    for (const [code, why] of [
      ["P0002", "variant_not_found"],
      ["CD137", "agent_or_run_not_of_shop"],
      ["CD139", "variant_archived"],
      ["CD145", "not_an_approved_proposal"],
      ["22023", "approved_input_invalid"],
    ] as const) {
      const { tool } = make({ fail: Object.assign(new Error("db"), { code }) });
      expect(
        await reason(
          (tool.execute as NonNullable<typeof tool.execute>)(ctx, {
            variant_id: VAR,
            new_price_minor: 5,
          }),
        ),
        code,
      ).toBe(why);
    }
    const boom = new Error("boom");
    expect(priceChangeFailure(boom)).toBe(boom);
  });
});
