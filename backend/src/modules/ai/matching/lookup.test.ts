import { describe, expect, it } from "vitest";
import { lookupItems, stockStateOf } from "./lookup.js";
import { createMatchingService } from "./service.js";
import type { MatchRepo } from "./repo.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { CATALOG } from "./fixtures.js";

const it1 = (name_text: string, quantity: number | null = null) => ({
  name_text,
  quantity,
  unit: null,
});
const opts = { currency: "PKR" };

describe("stockStateOf", () => {
  it("is a state: in stock, out of stock, or unknown when there is no stock row (never zero, never unlimited)", () => {
    expect(stockStateOf({ counted: true, available: 3 })).toBe("in_stock");
    expect(stockStateOf({ counted: true, available: 0 })).toBe("out_of_stock");
    expect(stockStateOf({ counted: false, available: 0 })).toBe("unknown");
    expect(stockStateOf({ counted: false, available: 99 })).toBe("unknown");
  });
});

describe("lookupItems", () => {
  it("a clear item is found with the price of ONE unit from the variant row and a stock state, whatever quantity was said", () => {
    const r = lookupItems(CATALOG, [it1("cheeni", 50)], opts);
    expect(r.entries).toEqual([
      {
        kind: "found",
        itemIndex: 0,
        itemText: "cheeni",
        info: { name: "Sugar 1 kg", unitCode: "kg", priceMinor: 20000, stock: "in_stock" },
      },
    ]);
  });
  it("needs no quantity, and a quantity above the stock is not a problem for a question (nothing is quoted)", () => {
    const r = lookupItems(CATALOG, [it1("cheeni"), it1("cheeni", 9999)], opts);
    expect(r.entries.map((e) => e.kind)).toEqual(["found", "found"]);
  });
  it("an unknown item is not_found and an ambiguous one lists the options with their own price and stock state", () => {
    const r = lookupItems(CATALOG, [it1("laptop"), it1("shirt")], opts);
    expect(r.entries[0]).toEqual({ kind: "not_found", itemIndex: 0, itemText: "laptop" });
    const choose = r.entries[1];
    expect(choose?.kind === "choose" && choose.options.map((o) => [o.name, o.stock])).toEqual([
      ["Cotton Shirt Medium", "in_stock"],
      ["Cotton Shirt Large", "out_of_stock"],
    ]);
  });
  it("a variant without a stock row has unknown stock", () => {
    const r = lookupItems(CATALOG, [it1("soap")], opts);
    expect(r.entries[0]?.kind === "found" && r.entries[0].info.stock).toBe("unknown");
  });
  it("never carries an id or a stock number, and passes the currency and the truncated flag on", () => {
    const r = lookupItems(CATALOG, [it1("cheeni")], { currency: null, truncated: true });
    expect(JSON.stringify(r)).not.toMatch(/variantId|productId|available|v01|p-sugar|"40"|:40/);
    expect(r.currency).toBeNull();
    expect(r.catalogTruncated).toBe(true);
    expect(lookupItems(CATALOG, [], opts).entries).toEqual([]);
  });
});

describe("matching service lookup", () => {
  it("reads in one agent transaction and answers with the same rows as resolve, cutting at the item limit", async () => {
    let txs = 0;
    const tx = {
      inAgentTx: async (_shop: string, fn: (q: Queryable) => Promise<unknown>) => {
        txs++;
        return fn({} as Queryable);
      },
    } as unknown as TxRunner;
    const repo = {
      loadMatchable: async () => ({ variants: CATALOG, truncated: false }),
      currency: async () => "PKR",
    } as unknown as MatchRepo;
    const svc = createMatchingService({ tx, repo });
    const l = await svc.lookup("shop", [it1("cheeni")]);
    expect(txs).toBe(1);
    expect(l.currency).toBe("PKR");
    expect(l.entries[0]?.kind).toBe("found");
    const many = await svc.lookup(
      "shop",
      Array.from({ length: 30 }, () => it1("cheeni")),
    );
    expect(many.entries).toHaveLength(20);
  });
});
