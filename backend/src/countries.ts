import { COUNTRIES } from "@chatdukan/shared";
import type { CountriesResponse } from "@chatdukan/shared";
import type { Config } from "./config.js";

export function isCountryEnabled(config: Config, code: string): boolean {
  return config.ENABLED_COUNTRIES.includes(code);
}

/**
 * Server-side gate for later phases: any signup, onboarding or pack-dependent action
 * must call this with the VERIFIED merchant business country, never a client value.
 */
export function listCountries(config: Config): CountriesResponse {
  return {
    countries: COUNTRIES.map((c) => ({
      code: c.code,
      nameEn: c.nameEn,
      nameNative: c.nameNative,
      currency: c.currency,
      defaultLanguage: c.defaultLanguage,
      languages: [...c.languages],
      rollout: c.rollout,
      enabled: isCountryEnabled(config, c.code),
    })),
  };
}
