import { COUNTRIES } from "../countries.js";
import { normalizePkMobile } from "./phone.js";
import type { CountryPack } from "./types.js";

export const pkPack: CountryPack = {
  country: COUNTRIES[0],
  defaults: {
    codDefault: true,
    // ASSUMPTION (not owner-confirmed): PKR 5,000. Owner must confirm.
    autoOrderValueLimitMinor: 500_000,
  },
  normalizePhone: normalizePkMobile,
};
