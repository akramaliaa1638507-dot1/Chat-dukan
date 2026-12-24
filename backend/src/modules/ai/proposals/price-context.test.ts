import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import {
  PRICE_CHANGE_TOOL,
  pgPriceContextPort,
  priceChangeOf,
  priceVariantIdOf,
} from "./price-context.js";
import type { PriceContext } from "./price-context.js";

// Phase 145: the lookup that lets the approval card show the product name and the price now. Pure parts and the SQL text.
const V = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const found = new Map<string, PriceContext>([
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
const item = (
  status: string,
  input: Record<string, unknown> = { variant_id: V, new_price_minor: 220000 },
  tool_key = PRICE_CHANGE_TOOL,
) => ({ tool_key, input, status }) as never;

describe("price change detail of a proposal", () => {
  it("shows the product, the variant, the price now as the old price and the new price while the change has not happened", () => {
    for (const s of ["proposed", "approved", "executing"]) {
      expect(priceChangeOf(item(s), found), s).toEqual({
        product_name: "Blue shirt",
        variant_name: "Size M",
        old_price_minor: 250000,
        new_price_minor: 220000,
        currency: "PKR",
      });
    }
  });
  it("leaves the old price out once the change ran, failed or was refused (the variant's price is not the old one any more)", () => {
    for (const s of ["executed", "failed", "rejected", "expired", "cancelled"])
      expect(priceChangeOf(item(s), found)?.old_price_minor, s).toBeNull();
  });
  it("is null for another tool, a bad input, or a variant that is not found", () => {
    expect(
      priceChangeOf(
        item("proposed", { variant_id: V, new_price_minor: 5 }, "followup.create"),
        found,
      ),
    ).toBeNull();
    expect(
      priceChangeOf(item("proposed", { variant_id: "nope", new_price_minor: 5 }), found),
    ).toBeNull();
    expect(
      priceChangeOf(item("proposed", { variant_id: V, new_price_minor: "5" }), found),
    ).toBeNull();
    expect(
      priceChangeOf(
        item("proposed", {
          variant_id: "ffffffff-ffff-4fff-8fff-ffffffffff01",
          new_price_minor: 5,
        }),
        found,
      ),
    ).toBeNull();
    expect(priceVariantIdOf(item("proposed", {}) as never)).toBeNull();
  });
  it("the lookup is one select pinned to the shop and the ids, and an empty id list asks nothing", async () => {
    const calls: { sql: string; values: unknown[] | undefined }[] = [];
    const q = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values });
        return {
          rows: [
            {
              id: V,
              variant_name: "Size M",
              product_name: "Blue shirt",
              price_minor: "250000",
              currency: "PKR",
            },
          ] as never[],
          rowCount: 1,
        };
      },
    } as Queryable;
    expect((await pgPriceContextPort.priceContext(q, "shop-1", [])).size).toBe(0);
    expect(calls).toHaveLength(0);
    const m = await pgPriceContextPort.priceContext(q, "shop-1", [V]);
    expect(m.get(V)).toEqual({
      productName: "Blue shirt",
      variantName: "Size M",
      currentPriceMinor: 250000,
      currency: "PKR",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.values).toEqual(["shop-1", [V]]);
    expect(calls[0]?.sql).toMatch(/where v\.shop_id = \$1 and v\.id = any\(\$2::uuid\[\]\)/);
    expect(calls[0]?.sql).not.toMatch(/\b(insert|update|delete)\b/i);
  });
});
