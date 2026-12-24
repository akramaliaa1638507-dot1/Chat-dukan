import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import type { ShopMembership } from "@chatdukan/shared";
import { requireShop } from "./middleware.js";
import type { IdentityStore } from "./store.js";

// Phase 163: a suspended or closed shop answers nothing to its members; onboarding and active shops are unchanged.
const U = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";
const mk = (status: string): ShopMembership =>
  ({
    id: SHOP,
    name: "S",
    slug: "s",
    business_country: "PK",
    default_language: "ur",
    default_currency: "PKR",
    timezone: "Asia/Karachi",
    status,
    role_key: "owner",
    permissions: ["orders.read"],
  }) as unknown as ShopMembership;

function run(status: string, permission?: "orders.read"): Promise<unknown> {
  const store = { getMembership: async () => mk(status) } as unknown as IdentityStore;
  const req = { params: { shopId: SHOP }, auth: { userId: U } } as unknown as Request;
  return new Promise((resolve) => {
    void requireShop(store, permission)(
      req,
      {} as Response,
      ((err?: unknown) => resolve(err ?? "next")) as NextFunction,
    );
  });
}

describe("requireShop and the shop status", () => {
  it("onboarding and active shops pass", async () => {
    expect(await run("onboarding")).toBe("next");
    expect(await run("active", "orders.read")).toBe("next");
  });
  it("suspended and closed shops are 403 shop_not_active, whatever the permission", async () => {
    for (const s of ["suspended", "closed"]) {
      expect(await run(s)).toMatchObject({ status: 403, code: "shop_not_active" });
      expect(await run(s, "orders.read")).toMatchObject({ status: 403, code: "shop_not_active" });
    }
  });
});
