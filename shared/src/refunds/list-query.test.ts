import { describe, expect, it } from "vitest";
import { listRefundsQuerySchema } from "./api.js";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("refund list query (phase 127)", () => {
  it("still takes exactly a payment or exactly an order", () => {
    expect(listRefundsQuerySchema.safeParse({ payment_id: ID }).success).toBe(true);
    expect(listRefundsQuerySchema.safeParse({ order_id: ID }).success).toBe(true);
    expect(listRefundsQuerySchema.safeParse({ payment_id: ID, order_id: ID }).success).toBe(false);
    expect(listRefundsQuerySchema.safeParse({}).success).toBe(false);
  });
  it("takes one status or a comma list, with an optional limit from the URL text", () => {
    expect(listRefundsQuerySchema.parse({ status: "requested" })).toEqual({
      status: ["requested"],
    });
    expect(listRefundsQuerySchema.parse({ status: "approved,processing", limit: "20" })).toEqual({
      status: ["approved", "processing"],
      limit: 20,
    });
  });
  it("refuses an unknown or empty status, too many, a bad limit and any extra key", () => {
    for (const bad of [
      { status: "" },
      { status: "deleted" },
      { status: "requested,nope" },
      { status: "requested,approved,rejected,processing,completed,failed,requested" },
      { status: "requested", limit: "0" },
      { status: "requested", limit: "51" },
      { status: "requested", payment_id: ID },
      { status: "requested", shop_id: ID },
      { status: ["requested"] },
    ]) {
      expect(listRefundsQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
