import { describe, expect, it } from "vitest";
import { settingsResponseSchema, updateSettingsRequestSchema } from "./settings.js";

describe("updateSettingsRequestSchema", () => {
  it("accepts any section alone or together", () => {
    expect(updateSettingsRequestSchema.safeParse({ ai: { provider: "google" } }).success).toBe(
      true,
    );
    expect(
      updateSettingsRequestSchema.safeParse({
        business: { name: "Ali Store" },
        delivery: { methods: ["couriers"] },
      }).success,
    ).toBe(true);
    expect(
      updateSettingsRequestSchema.safeParse({
        ordering: { mode: "approval", auto_limit_minor: null },
      }).success,
    ).toBe(true);
  });
  it("refuses an empty body, empty sections and unknown fields (no country, no shop id)", () => {
    for (const bad of [
      {},
      { business: {} },
      { business: { business_country: "PK" } },
      { shop_id: "x" },
      { ai: { provider: "skynet" } },
      { ordering: { mode: "automatic", auto_limit_minor: null } },
      { business: { name: "A" } },
    ]) {
      expect(updateSettingsRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("settingsResponseSchema", () => {
  const good = {
    business: {
      name: "Ali",
      business_country: "PK",
      timezone: "Asia/Karachi",
      currency: "PKR",
      status: "active",
    },
    languages: { dashboard_language: "ur", customer_languages: ["ur"] },
    ordering: { mode: "automatic", auto_limit_minor: 500000 },
    delivery: { methods: ["own_riders"] },
    ai: { provider: "openai" },
    notifications: { channels: ["web"] },
    assistant: { available: false, autonomy_level: null },
    editable: { currency: false },
    customized: true,
  };
  it("accepts a full answer", () => {
    expect(settingsResponseSchema.safeParse(good).success).toBe(true);
  });
  it("the assistant autonomy setting is reserved: it can only be 'not available' for now", () => {
    expect(
      settingsResponseSchema.safeParse({
        ...good,
        assistant: { available: true, autonomy_level: 2 },
      }).success,
    ).toBe(false);
  });
});
