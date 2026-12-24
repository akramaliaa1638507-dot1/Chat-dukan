import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import {
  COUNT_CORRECT_LIMITS,
  correctionFailure,
  createInventoryCorrectionTools,
  registerInventoryCorrectionTools,
} from "./inventory-corrections.js";
import type { InventoryCorrectionsRepo } from "./inventory-corrections.js";
import { ToolRegistry } from "./registry.js";

// Phase 138: the stock count correction tool with an in-memory stand-in for the database function of migration 56 (its rules are tested in supabase/tests/ai_count_correct.sql, not run yet).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VAR = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const q = { query: async () => ({ rows: [] as never[], rowCount: 0 }) } as Queryable;
const ctx = (limits: Record<string, unknown> = { max_units_per_correction: 10 }) => ({
  q,
  shopId: SHOP,
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: "run-1:1",
  limits,
});

function make(opts: { fail?: unknown } = {}) {
  const calls: Parameters<InventoryCorrectionsRepo["correct"]>[1][] = [];
  const repo: InventoryCorrectionsRepo = {
    correct: async (_q, i) => {
      calls.push(i);
      if (opts.fail) throw opts.fail;
      return { movementId: "42", delta: -3, onHandAfter: 17, created: true };
    },
  };
  return { tool: createInventoryCorrectionTools({ repo })[0]!, calls };
}
const run = (
  t: ReturnType<typeof make>["tool"],
  input: unknown,
  limits?: Record<string, unknown>,
) => (t.execute as NonNullable<typeof t.execute>)(ctx(limits), input);
const reason = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ToolFailure ? e.message : "other";
  }
};

describe("inventory.count_correct", () => {
  it("is a bounded write that needs inventory.adjust and the limit max_units_per_correction", () => {
    const { tool } = make();
    expect(tool).toMatchObject({
      key: "inventory.count_correct",
      riskClass: "bounded_write",
      requiredPermission: "inventory.adjust",
      scope: "shop",
      idempotency: "run_and_call_index",
    });
    expect([...tool.limits]).toEqual([...COUNT_CORRECT_LIMITS]);
    expect([...COUNT_CORRECT_LIMITS]).toEqual(["max_units_per_correction"]);
  });
  it("passes the variant, the counted quantity, the note, the limit of the grant and the agent and run of the call", async () => {
    const { tool, calls } = make();
    expect(
      await run(tool, { variant_id: VAR, counted_quantity: 17.25, note: "  Shelf count.  " }),
    ).toEqual({ movement_id: "42", delta: -3, on_hand_after: 17, created: true });
    expect(calls).toEqual([
      {
        variantId: VAR,
        counted: 17.25,
        note: "Shelf count.",
        maxUnits: 10,
        agentId: "agent-1",
        runId: "run-1",
      },
    ]);
  });
  it("accepts a count of zero", async () => {
    const { tool, calls } = make();
    await run(tool, { variant_id: VAR, counted_quantity: 0, note: "Empty shelf." });
    expect(calls[0]?.counted).toBe(0);
  });
  it("refuses a missing or bad limit before anything is written", async () => {
    const { tool, calls } = make();
    for (const l of [
      {},
      { max_units_per_correction: 0 },
      { max_units_per_correction: 1.5 },
      { max_units_per_correction: "10" },
      { max_notes_per_day: 10 },
    ]) {
      expect(
        await reason(run(tool, { variant_id: VAR, counted_quantity: 5, note: "x" }, l)),
        JSON.stringify(l),
      ).toBe("limit_not_set");
    }
    expect(calls).toHaveLength(0);
  });
  it("refuses a bad input: a negative or huge count, too many decimals, no note, a long note, an extra field such as a price, a reserved amount or a reason", async () => {
    const { tool, calls } = make();
    const base = { variant_id: VAR, counted_quantity: 5, note: "x" };
    for (const bad of [
      { ...base, counted_quantity: -1 },
      { ...base, counted_quantity: 1e10 },
      { ...base, counted_quantity: 1.00001 },
      { ...base, note: "   " },
      { ...base, note: "x".repeat(201) },
      { ...base, variant_id: "nope" },
      { variant_id: VAR, note: "x" },
      { ...base, price_minor: 5 },
      { ...base, reserved: 0 },
      { ...base, reason: "restock" },
      { ...base, shop_id: SHOP },
    ]) {
      expect(await reason(run(tool, bad)), JSON.stringify(bad)).toBe("other");
    }
    expect(calls).toHaveLength(0);
  });
  it("turns the refusals of the database into short readable reasons", async () => {
    for (const [code, why] of [
      ["P0002", "variant_not_found"],
      ["CD137", "agent_or_run_not_of_shop"],
      ["CD139", "variant_archived"],
      ["CD140", "change_above_limit"],
      ["CD141", "below_reserved"],
      ["CD142", "tracked_variant"],
      ["22023", "limit_or_count_invalid"],
      ["23514", "fraction_or_note_invalid"],
    ] as const) {
      const { tool } = make({ fail: Object.assign(new Error("db"), { code }) });
      expect(
        await reason(run(tool, { variant_id: VAR, counted_quantity: 5, note: "x" })),
        code,
      ).toBe(why);
    }
    const boom = new Error("boom");
    expect(correctionFailure(boom)).toBe(boom);
  });
  it("is registered once by the worker call", () => {
    const registry = new ToolRegistry();
    registerInventoryCorrectionTools(registry, {
      correct: async () => ({ movementId: null, delta: 0, onHandAfter: 0, created: false }),
    });
    expect(registry.get("inventory.count_correct")?.riskClass).toBe("bounded_write");
  });
});
