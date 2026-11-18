import { describe, expect, it } from "vitest";
import {
  COUNTRIES,
  CURRENCIES,
  LANGUAGES,
  UI_LANGUAGES,
  detectUiLanguage,
  formatMoney,
  getCurrency,
  getLanguage,
  getMerchantDefaults,
  getCountryPack,
  languageDirection,
  merchantDefaultsSchema,
  moneySchema,
  normalizeE164,
  normalizePkMobile,
  resolveUiLanguage,
} from "../index.js";

describe("registry consistency (contract for every country pack)", () => {
  it("has unique codes", () => {
    for (const list of [COUNTRIES, CURRENCIES, LANGUAGES]) {
      const codes = list.map((x) => x.code);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it.each(COUNTRIES.map((c) => [c.code, c] as const))("%s is internally consistent", (_code, c) => {
    expect(getCurrency(c.currency)).toBeDefined();
    expect(c.languages).toContain(c.defaultLanguage);
    for (const l of c.languages) expect(getLanguage(l)).toBeDefined();
    expect(c.callingCode).toMatch(/^\d{1,3}$/);
    expect(c.code).toMatch(/^[A-Z]{2}$/);
    if (c.defaultTimezone !== null) expect(c.timezones).toContain(c.defaultTimezone);
    for (const tz of c.timezones)
      expect(() => new Intl.DateTimeFormat("en", { timeZone: tz })).not.toThrow();
    expect(c.status).toBe("design_only");
    expect(getCountryPack(c.code)).toBeDefined();
  });

  it("has exactly the ten countries from the brief", () => {
    expect(COUNTRIES.map((c) => c.code).sort()).toEqual([
      "AE",
      "AF",
      "CN",
      "FR",
      "GB",
      "IN",
      "PK",
      "RU",
      "SA",
      "US",
    ]);
  });

  it("marks only Pakistan as launch and China, Russia, Afghanistan as needing approval", () => {
    expect(COUNTRIES.filter((c) => c.rollout === "launch").map((c) => c.code)).toEqual(["PK"]);
    expect(
      COUNTRIES.filter((c) => c.rollout === "needs_approval")
        .map((c) => c.code)
        .sort(),
    ).toEqual(["AF", "CN", "RU"]);
  });

  it("has correct directions", () => {
    for (const code of ["ur", "ar", "ps", "prs"]) expect(languageDirection(code)).toBe("rtl");
    for (const code of ["en", "ur-Latn", "hi", "fr", "ru", "zh-Hans"])
      expect(languageDirection(code)).toBe("ltr");
  });
});

describe("merchant defaults", () => {
  it.each(COUNTRIES.map((c) => c.code))("%s defaults match the schema", (code) => {
    const d = getMerchantDefaults(code);
    expect(d).not.toBeNull();
    expect(merchantDefaultsSchema.safeParse(d).success).toBe(true);
  });

  it("Pakistan defaults", () => {
    const d = getMerchantDefaults("PK");
    expect(d?.currency).toBe("PKR");
    expect(d?.cod).toBe(true);
    expect(d?.autoOrderValueLimit).toEqual({ amount_minor: 500000, currency: "PKR" });
    expect(d?.messageRetentionDays).toBe(365);
  });

  it("countries without a confirmed limit give no default limit", () => {
    expect(getMerchantDefaults("GB")?.autoOrderValueLimit).toBeNull();
  });

  it("unknown country gives null", () => {
    expect(getMerchantDefaults("XX")).toBeNull();
  });
});

describe("phone normalization", () => {
  it.each([
    ["03001234567", "+923001234567"],
    ["0300-1234567", "+923001234567"],
    ["+92 300 1234567", "+923001234567"],
    ["923001234567", "+923001234567"],
    ["00923001234567", "+923001234567"],
    ["3001234567", "+923001234567"],
  ])("PK accepts %s", (input, expected) => {
    expect(normalizePkMobile(input)).toBe(expected);
  });

  it.each(["", "0421234567", "+971501234567", "0300123456", "abc", "030012345678"])(
    "PK rejects %s",
    (input) => {
      expect(normalizePkMobile(input)).toBeNull();
    },
  );

  it("generic E.164", () => {
    expect(normalizeE164("+44 7700 900123")).toBe("+447700900123");
    expect(normalizeE164("07700900123")).toBeNull();
  });

  it("each pack exposes its own rule", () => {
    expect(getCountryPack("PK")?.normalizePhone("03001234567")).toBe("+923001234567");
    expect(getCountryPack("GB")?.normalizePhone("03001234567")).toBeNull();
  });
});

describe("languages and money", () => {
  it("ui languages are exactly those with translations", () => {
    expect(UI_LANGUAGES.map((l) => l.code)).toEqual(["en", "ur"]);
  });

  it("detects a suggestion from device tags", () => {
    expect(detectUiLanguage(["ur-PK", "en-US"])).toBe("ur");
    expect(detectUiLanguage(["en_GB"])).toBe("en");
    expect(detectUiLanguage(["fr-FR"])).toBe("en");
    expect(detectUiLanguage([])).toBe("en");
    expect(resolveUiLanguage("hi")).toBe("en");
  });

  it("formats minor units without floats in storage", () => {
    expect(formatMoney({ amount_minor: 125000, currency: "PKR" }, "en")).toContain("1,250");
    expect(() => formatMoney({ amount_minor: 1, currency: "XXX" }, "en")).toThrow();
  });

  it("money schema rejects floats and unknown currencies", () => {
    expect(moneySchema.safeParse({ amount_minor: 100, currency: "PKR" }).success).toBe(true);
    expect(moneySchema.safeParse({ amount_minor: 10.5, currency: "PKR" }).success).toBe(false);
    expect(moneySchema.safeParse({ amount_minor: 100, currency: "ZZZ" }).success).toBe(false);
  });
});
