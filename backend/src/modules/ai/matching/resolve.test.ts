import { describe, expect, it } from "vitest";
import { resolveItems } from "./resolve.js";
import { createMatchingService, MAX_RESOLVE_ITEMS } from "./service.js";
import type { MatchRepo } from "./repo.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { CATALOG } from "./fixtures.js";

const it1 = (name_text: string, quantity: number | null = 1, unit: string | null = null) => ({
  name_text,
  quantity,
  unit,
});
const opts = { currency: "PKR" };

describe("resolveItems", () => {
  it("a clear item in stock is complete with a backend price", () => {
    const r = resolveItems(CATALOG, [it1("cheeni", 2)], opts);
    expect(r.complete).toBe(true);
    expect(r.clarifications).toEqual([]);
    expect(r.subtotalMinor).toBe(40000);
    expect(r.lines[0]?.line?.variantId).toBe("v01");
  });
  it("an unknown item, an ambiguous item and a missing quantity each become one question", () => {
    const r = resolveItems(CATALOG, [it1("laptop"), it1("shirt"), it1("cheeni", null)], opts);
    expect(r.complete).toBe(false);
    expect(r.clarifications.map((c) => c.kind)).toEqual([
      "item_not_found",
      "choose_variant",
      "quantity_missing",
    ]);
    const choose = r.clarifications[1];
    expect(choose?.kind === "choose_variant" && choose.options.map((o) => o.label)).toEqual([
      "Cotton Shirt Medium",
      "Cotton Shirt Large",
    ]);
    expect(r.subtotalMinor).toBeNull();
  });
  it("the subtotal counts only valid lines, and out of stock and unknown stock are questions", () => {
    const r = resolveItems(
      CATALOG,
      [it1("cotton shirt medium", 2), it1("cotton shirt large", 1), it1("soap", 1)],
      opts,
    );
    expect(r.subtotalMinor).toBe(360000);
    expect(r.clarifications.map((c) => c.kind)).toEqual(["out_of_stock", "stock_unknown"]);
    expect(r.complete).toBe(false);
  });
  it("a wrong step is quantity_invalid with the rule so the reply can name it", () => {
    const r = resolveItems(CATALOG, [it1("cheeni", 0.3)], opts);
    expect(r.clarifications[0]).toMatchObject({
      kind: "quantity_invalid",
      minQuantity: 0.25,
      quantityStep: 0.25,
      unitCode: "kg",
    });
  });
  it("no items is never complete, and the truncated flag is passed on", () => {
    expect(resolveItems(CATALOG, [], opts).complete).toBe(false);
    expect(
      resolveItems(CATALOG, [it1("cheeni")], { currency: null, truncated: true }).catalogTruncated,
    ).toBe(true);
  });
  it("the same input always gives the same answer", () => {
    const items = [it1("shirt"), it1("aata", 2), it1("nothing")];
    expect(resolveItems(CATALOG, items, opts)).toEqual(
      resolveItems([...CATALOG].reverse(), items, opts),
    );
  });
});

describe("matching service", () => {
  it("reads in ONE agent transaction of the shop, cuts the items and returns the resolution", async () => {
    const seen: string[] = [];
    const q: Queryable = { query: async () => ({ rows: [], rowCount: 0 }) };
    const tx: TxRunner = {
      inUserTx: () => {
        throw new Error("no");
      },
      inShopTx: () => {
        throw new Error("no");
      },
      inJobTx: () => {
        throw new Error("no");
      },
      inAgentTx: async (shopId, fn) => {
        seen.push(`agent ${shopId}`);
        return fn(q);
      },
    };
    const repo: MatchRepo = {
      loadMatchable: async () => ({ variants: CATALOG, truncated: false }),
      currency: async () => "PKR",
    };
    const svc = createMatchingService({ tx, repo });
    const many = Array.from({ length: MAX_RESOLVE_ITEMS + 5 }, () => it1("cheeni"));
    const r = await svc.resolve("shop-1", many);
    expect(seen).toEqual(["agent shop-1"]);
    expect(r.lines).toHaveLength(MAX_RESOLVE_ITEMS);
    expect(r.currency).toBe("PKR");
  });
});
