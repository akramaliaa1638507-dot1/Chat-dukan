import { describe, expect, it } from "vitest";
import { PERMISSIONS, SYSTEM_ROLE_KEYS, hasPermission, isPermissionKey } from "../permissions.js";
import { createShopRequestSchema } from "../schemas/shop.js";
import type { ShopMembership } from "../schemas/shop.js";
import { pickActiveShop } from "./pick-active.js";

function shop(id: string, status: ShopMembership["status"] = "active"): ShopMembership {
  return {
    id,
    name: `Shop ${id}`,
    slug: `shop-${id}`,
    business_country: "PK",
    default_language: "ur",
    default_currency: "PKR",
    timezone: "Asia/Karachi",
    status,
    role_key: "owner",
    permissions: ["shop.read"],
  };
}

describe("pickActiveShop", () => {
  const a = shop("11111111-1111-4111-8111-111111111111");
  const b = shop("22222222-2222-4222-8222-222222222222");
  const closed = shop("33333333-3333-4333-8333-333333333333", "closed");

  it("uses the stored shop while it is still in the list", () => {
    expect(pickActiveShop([a, b], b.id)).toBe(b);
  });
  it("ignores a stored id that is not in the list (removed or foreign shop)", () => {
    expect(pickActiveShop([a, b], "99999999-9999-4999-8999-999999999999")).toBe(a);
  });
  it("falls back to the first usable shop and skips closed shops", () => {
    expect(pickActiveShop([closed, b], null)).toBe(b);
  });
  it("returns null when there is nothing usable", () => {
    expect(pickActiveShop([], null)).toBeNull();
    expect(pickActiveShop([closed], null)).toBeNull();
  });
});

describe("permissions", () => {
  it("has no duplicates and every key looks like area.action", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const key of PERMISSIONS) expect(key).toMatch(/^[a-z]+\.[a-z]+$/);
  });
  it("recognises known keys only", () => {
    expect(isPermissionKey("orders.approve")).toBe(true);
    expect(isPermissionKey("orders.everything")).toBe(false);
  });
  it("hasPermission checks a list", () => {
    expect(hasPermission(["shop.read"], "shop.read")).toBe(true);
    expect(hasPermission(["shop.read"], "billing.manage")).toBe(false);
  });
  it("lists the four system roles", () => {
    expect([...SYSTEM_ROLE_KEYS]).toEqual(["owner", "admin", "staff", "rider"]);
  });
});

describe("createShopRequestSchema", () => {
  it("accepts a name and a known country", () => {
    expect(
      createShopRequestSchema.safeParse({ name: "  Ali Store ", business_country: "PK" }).success,
    ).toBe(true);
  });
  it("trims the name", () => {
    expect(
      createShopRequestSchema.parse({ name: "  Ali Store ", business_country: "PK" }).name,
    ).toBe("Ali Store");
  });
  it("refuses a short name, an unknown country and a client-sent currency is dropped", () => {
    expect(createShopRequestSchema.safeParse({ name: "A", business_country: "PK" }).success).toBe(
      false,
    );
    expect(
      createShopRequestSchema.safeParse({ name: "Ali Store", business_country: "ZZ" }).success,
    ).toBe(false);
    const parsed = createShopRequestSchema.parse({
      name: "Ali Store",
      business_country: "PK",
      default_currency: "USD",
    });
    expect("default_currency" in parsed).toBe(false);
  });
});

import { timezoneChoices, validateCreateShopForm } from "./create-form.js";

describe("create shop form", () => {
  it("accepts a name and a country with one time zone", () => {
    const r = validateCreateShopForm({ name: "Ali Store", country: "PK", timezone: null });
    expect(r).toEqual({ ok: true, value: { name: "Ali Store", business_country: "PK" } });
  });
  it("names the first problem field", () => {
    expect(validateCreateShopForm({ name: "Ali Store", country: null, timezone: null })).toEqual({
      ok: false,
      field: "country",
    });
    expect(validateCreateShopForm({ name: "A", country: "PK", timezone: null })).toEqual({
      ok: false,
      field: "name",
    });
  });
  it("needs a chosen time zone for a country with several", () => {
    expect(timezoneChoices("US").defaultZone).toBeNull();
    expect(validateCreateShopForm({ name: "Ali Store", country: "US", timezone: null })).toEqual({
      ok: false,
      field: "timezone",
    });
    expect(
      validateCreateShopForm({ name: "Ali Store", country: "US", timezone: "Europe/Paris" }),
    ).toEqual({ ok: false, field: "timezone" });
    const ok = validateCreateShopForm({
      name: "Ali Store",
      country: "US",
      timezone: "America/Chicago",
    });
    expect(ok).toEqual({
      ok: true,
      value: { name: "Ali Store", business_country: "US", timezone: "America/Chicago" },
    });
  });
});
