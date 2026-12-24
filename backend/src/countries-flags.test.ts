import { describe, expect, it } from "vitest";
import type { FlagAnswer } from "@chatdukan/shared";
import { loadConfig } from "./config.js";
import { isCountryEnabledNow, listCountries, type CountryFlags } from "./countries.js";

const config = (env: Record<string, string> = {}) =>
  loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", ...env });
const flagsWith = (answers: Record<string, FlagAnswer>): CountryFlags => ({
  check: async (_key, ctx) => answers[ctx?.country ?? ""] ?? { enabled: false, source: "default" },
});
const broken: CountryFlags = {
  check: async () => {
    throw new Error("db down");
  },
};

describe("country gate with feature flags (phase 147)", () => {
  it("no flags service: the server setting decides, as before", async () => {
    expect(await isCountryEnabledNow(config(), "PK")).toBe(true);
    expect(await isCountryEnabledNow(config(), "AE")).toBe(false);
  });
  it("no row for the country: the server setting decides", async () => {
    const f = flagsWith({});
    expect(await isCountryEnabledNow(config(), "PK", f)).toBe(true);
    expect(await isCountryEnabledNow(config(), "AE", f)).toBe(false);
  });
  it("a row turns a country on even when the setting does not list it", async () => {
    expect(
      await isCountryEnabledNow(
        config(),
        "AE",
        flagsWith({ AE: { enabled: true, source: "row_on" } }),
      ),
    ).toBe(true);
  });
  it("a row that says off closes a country the setting lists", async () => {
    expect(
      await isCountryEnabledNow(
        config(),
        "PK",
        flagsWith({ PK: { enabled: false, source: "row_off" } }),
      ),
    ).toBe(false);
  });
  it("when the flags cannot be read, the setting decides (a country the setting keeps closed stays closed)", async () => {
    expect(await isCountryEnabledNow(config(), "PK", broken)).toBe(true);
    expect(await isCountryEnabledNow(config(), "AE", broken)).toBe(false);
  });
  it("the country list shows the same answer as the gate", async () => {
    const body = await listCountries(
      config(),
      flagsWith({
        PK: { enabled: false, source: "row_off" },
        AE: { enabled: true, source: "row_on" },
      }),
    );
    expect(body.countries).toHaveLength(10);
    expect(body.countries.filter((c) => c.enabled).map((c) => c.code)).toEqual(["AE"]);
  });
});
