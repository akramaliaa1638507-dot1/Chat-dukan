import { getCountryPack } from "./packs/index.js";
import type { MerchantDefaults } from "../schemas/registry.js";

/** Global default set (brief 3.8 and assumption 9). Country packs override parts of it. */
export const GLOBAL_DEFAULTS = {
  aiOrderMode: "automatic",
  messageRetentionDays: 365,
  messageRetentionDaysOptions: [90, 180, 365, 730],
  mediaRetentionDays: 90,
  reservationHold: { codHours: 24, gatewayLinkMinutes: 30, manualReviewHours: 24 },
} as const;

/**
 * Defaults pre-selected in the onboarding wizard for a verified business country.
 * Returns null for an unknown country. The merchant can change everything.
 */
export function getMerchantDefaults(countryCode: string): MerchantDefaults | null {
  const pack = getCountryPack(countryCode);
  if (!pack) return null;
  const { country, defaults } = pack;
  return {
    country: country.code,
    language: country.defaultLanguage,
    currency: country.currency as MerchantDefaults['currency'],
    timezone: country.defaultTimezone,
    cod: defaults.codDefault,
    aiOrderMode: GLOBAL_DEFAULTS.aiOrderMode,
    autoOrderValueLimit:
      defaults.autoOrderValueLimitMinor === null
        ? null
        : { amount_minor: defaults.autoOrderValueLimitMinor, currency: country.currency as MerchantDefaults['currency'] },
    messageRetentionDays: GLOBAL_DEFAULTS.messageRetentionDays,
    mediaRetentionDays: GLOBAL_DEFAULTS.mediaRetentionDays,
    reservationHold: { ...GLOBAL_DEFAULTS.reservationHold },
  };
}
