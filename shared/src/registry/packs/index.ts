import { COUNTRIES, getCountry } from "../countries.js";
import type { CountryDef } from "../types.js";
import { normalizeE164 } from "./phone.js";
import { pkPack } from "./pk.js";
import type { CountryPack } from "./types.js";

export type { CountryPack, PackDefaults } from "./types.js";
export { normalizeE164, normalizePkMobile } from "./phone.js";

// Provisional general-knowledge defaults for countries that are not switched on. Each needs
// review when that country is enabled (brief 3.1). Pakistan is the only launch market.
const GENERIC_COD_DEFAULT: Record<string, boolean> = { IN: true, SA: true, AE: true, AF: true };

function genericPack(country: CountryDef): CountryPack {
  return {
    country,
    defaults: {
      codDefault: GENERIC_COD_DEFAULT[country.code] ?? false,
      autoOrderValueLimitMinor: null,
    },
    normalizePhone: normalizeE164,
  };
}

const PACKS: Record<string, CountryPack> = Object.fromEntries(
  COUNTRIES.map((c) => [c.code, c.code === "PK" ? pkPack : genericPack(c)]),
);

export function getCountryPack(code: string): CountryPack | undefined {
  return getCountry(code) ? PACKS[code] : undefined;
}
