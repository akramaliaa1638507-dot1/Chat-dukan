import { describe, expect, it } from "vitest";
import {
  FEATURE_FLAGS,
  FLAG_KEYS,
  flagRowSchema,
  isFlagKey,
  resolveFlag,
  type FlagRow,
} from "./flags.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const row = (
  flag_key: string,
  scope: FlagRow["scope"],
  scope_value: string | null,
  enabled: boolean,
): FlagRow => ({ flag_key, scope, scope_value, enabled });

describe("feature flags: resolveFlag", () => {
  it("no row: the code default decides", () => {
    expect(resolveFlag("country.enabled", [], { country: "PK" })).toEqual({
      enabled: false,
      source: "default",
    });
    expect(resolveFlag("ai.merchant_assistant.enabled", [], { shopId: SHOP })).toEqual({
      enabled: true,
      source: "default",
    });
  });
  it("a country row turns a country on, and only that country", () => {
    const rows = [row("country.enabled", "country", "PK", true)];
    expect(resolveFlag("country.enabled", rows, { country: "PK" }).enabled).toBe(true);
    expect(resolveFlag("country.enabled", rows, { country: "IN" }).enabled).toBe(false);
    expect(resolveFlag("country.enabled", rows, {}).enabled).toBe(false);
  });
  it("a global off cannot be undone by a shop or country row", () => {
    const rows = [
      row("channel.whatsapp.enabled", "global", null, false),
      row("channel.whatsapp.enabled", "shop", SHOP, true),
      row("channel.whatsapp.enabled", "country", "PK", true),
    ];
    expect(resolveFlag("channel.whatsapp.enabled", rows, { shopId: SHOP, country: "PK" })).toEqual({
      enabled: false,
      source: "row_off",
    });
  });
  it("a shop off stops that shop only", () => {
    const rows = [row("ai.merchant_assistant.enabled", "shop", SHOP, false)];
    expect(resolveFlag("ai.merchant_assistant.enabled", rows, { shopId: SHOP }).enabled).toBe(
      false,
    );
    expect(resolveFlag("ai.merchant_assistant.enabled", rows, { shopId: OTHER }).enabled).toBe(
      true,
    );
  });
  it("a row at a scope the flag does not allow is ignored", () => {
    const rows = [
      row("ai.company_assistant.enabled", "shop", SHOP, false),
      row("country.enabled", "global", null, true),
    ];
    expect(resolveFlag("ai.company_assistant.enabled", rows, { shopId: SHOP }).enabled).toBe(true);
    expect(resolveFlag("country.enabled", rows, { country: "PK" }).enabled).toBe(false);
  });
  it("a row of another flag, or a global row with a value, does not apply", () => {
    expect(
      resolveFlag("ai.company_assistant.enabled", [
        row("ai.merchant_assistant.enabled", "global", null, false),
      ]).enabled,
    ).toBe(true);
    expect(
      resolveFlag("ai.company_assistant.enabled", [
        row("ai.company_assistant.enabled", "global", "x", false),
      ]).enabled,
    ).toBe(true);
  });
  it("an unknown key is off", () => {
    expect(resolveFlag("nope.enabled", [row("nope.enabled", "global", null, true)])).toEqual({
      enabled: false,
      source: "unknown_key",
    });
    expect(isFlagKey("toString")).toBe(false);
  });
});

describe("feature flags: the list", () => {
  it("every key has the shape the database accepts and at least one scope", () => {
    for (const key of FLAG_KEYS) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
      expect(key.length).toBeGreaterThanOrEqual(3);
      expect(key.length).toBeLessThanOrEqual(80);
      expect(FEATURE_FLAGS[key].scopes.length).toBeGreaterThan(0);
    }
  });
  it("the row schema accepts a reader row and refuses a bad scope", () => {
    expect(flagRowSchema.safeParse(row("country.enabled", "country", "PK", true)).success).toBe(
      true,
    );
    expect(
      flagRowSchema.safeParse({
        flag_key: "a.b",
        scope: "planet",
        scope_value: null,
        enabled: true,
      }).success,
    ).toBe(false);
  });
});
