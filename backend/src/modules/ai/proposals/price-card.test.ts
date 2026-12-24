import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { ToolRegistry } from "../tools/registry.js";
import type { ProposalApiRepo, ProposalRow } from "./api-repo.js";
import { createProposalsService } from "./api-service.js";
import type { PriceContextPort } from "./price-context.js";

// Phase 145: the approval card of a price change gets the product name and the price now; other proposals are untouched. Fakes only.
const SHOP = "11111111-1111-4111-8111-111111111111";
const USER = "33333333-3333-4333-8333-333333333333";
const V = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const row = (
  id: string,
  tool_key: string,
  input: Record<string, unknown>,
  status: ProposalRow["status"] = "proposed",
): ProposalRow => ({
  id,
  tool_key,
  summary: "s",
  status,
  status_reason: null,
  input,
  agent_id: "a0000000-0000-4000-8000-0000000000a1",
  run_id: "a0000000-0000-4000-8000-0000000000b1",
  evidence_count: 0,
  decided_by: null,
  decided_at: null,
  executed_at: null,
  created_at: new Date("2026-12-21T10:00:00Z"),
  expires_at: new Date("2026-12-22T10:00:00Z"),
  expired: false,
});

function make(rows: ProposalRow[]) {
  const lookupCalls: string[][] = [];
  const repo = {
    list: async () => rows,
    get: async (_q: Queryable, _s: string, id: string) => rows.find((r) => r.id === id) ?? null,
    decide: async () => null,
  } as unknown as ProposalApiRepo;
  const lookups: PriceContextPort = {
    priceContext: async (_q, _s, ids) => {
      lookupCalls.push([...ids]);
      return new Map([
        [
          V,
          {
            productName: "Blue shirt",
            variantName: "Size M",
            currentPriceMinor: 250000,
            currency: "PKR",
          },
        ],
      ]);
    },
  };
  const tx = {
    inShopTx: (_u: string, _s: string, fn: (q: Queryable) => Promise<unknown>) =>
      fn({} as Queryable),
  } as unknown as TxRunner;
  const service = createProposalsService({
    tx,
    repo,
    registry: new ToolRegistry(),
    outbox: { enqueue: async () => ({ id: "e", inserted: true }) } as never,
    lookups,
  });
  return { service, lookupCalls };
}
const shop = { id: SHOP, permissions: ["ai.use"] };

describe("approval card of a price change", () => {
  it("adds the product, the variant, the price now (as the old price) and the new price to a waiting price proposal, with one lookup for all of them", async () => {
    const t = make([
      row("p1", "catalog.price_change", { variant_id: V, new_price_minor: 220000 }),
      row("p2", "catalog.price_change", { variant_id: V, new_price_minor: 200000 }),
    ]);
    const items = (await t.service.list(USER, shop)).items;
    expect(items[0]?.price_change).toEqual({
      product_name: "Blue shirt",
      variant_name: "Size M",
      old_price_minor: 250000,
      new_price_minor: 220000,
      currency: "PKR",
    });
    expect(items[1]?.price_change?.new_price_minor).toBe(200000);
    expect(t.lookupCalls).toEqual([[V]]);
  });
  it("get adds it too; an executed proposal shows no old price", async () => {
    const t = make([
      row("p1", "catalog.price_change", { variant_id: V, new_price_minor: 220000 }, "executed"),
    ]);
    const item = await t.service.get(USER, shop, "p1");
    expect(item.price_change).toMatchObject({
      product_name: "Blue shirt",
      old_price_minor: null,
      new_price_minor: 220000,
    });
  });
  it("other tools are returned as they are and cause no lookup", async () => {
    const t = make([row("p3", "followup.create", { conversation_id: "x" })]);
    const items = (await t.service.list(USER, shop)).items;
    expect(items[0]?.price_change).toBeUndefined();
    expect(t.lookupCalls).toHaveLength(0);
  });
});
