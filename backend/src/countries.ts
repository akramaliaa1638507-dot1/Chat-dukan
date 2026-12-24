import { COUNTRIES } from "@chatdukan/shared";
import type { CountriesResponse } from "@chatdukan/shared";
import type { Config } from "./config.js";
import type { FeatureFlagsService } from "./modules/feature-flags/service.js";

/** The part of the flags service the country gate needs (a test can pass a tiny stand-in). */
export type CountryFlags = Pick<FeatureFlagsService, "check">;

/** The server setting alone. Phase 147: this is now only the FALLBACK of `isCountryEnabledNow` (a country with no `country.enabled` row follows it). */
export function isCountryEnabled(config: Config, code: string): boolean {
  return config.ENABLED_COUNTRIES.includes(code);
}

/**
 * Phase 147: the real country gate. A `country.enabled` row for the country (on OR off) decides. With no row, or with no flags service, or when the
 * flags cannot be read, the server setting `ENABLED_COUNTRIES` decides, so nothing changes until a row is set and a database outage never opens a country the setting keeps closed.
 */
export async function isCountryEnabledNow(
  config: Config,
  code: string,
  flags?: CountryFlags,
): Promise<boolean> {
  if (flags) {
    try {
      const answer = await flags.check("country.enabled", { country: code });
      if (answer.source !== "default") return answer.enabled;
    } catch {
      // fall through to the server setting
    }
  }
  return isCountryEnabled(config, code);
}

/**
 * Server-side gate for later phases: any signup, onboarding or pack-dependent action
 * must call this with the VERIFIED merchant business country, never a client value.
 */
export async function listCountries(
  config: Config,
  flags?: CountryFlags,
): Promise<CountriesResponse> {
  const enabled = await Promise.all(
    COUNTRIES.map((c) => isCountryEnabledNow(config, c.code, flags)),
  );
  return {
    countries: COUNTRIES.map((c, i) => ({
      code: c.code,
      nameEn: c.nameEn,
      nameNative: c.nameNative,
      currency: c.currency,
      defaultLanguage: c.defaultLanguage,
      languages: [...c.languages],
      rollout: c.rollout,
      enabled: enabled[i] === true,
    })),
  };
}
