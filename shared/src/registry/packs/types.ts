import type { CountryDef } from "../types.js";

export interface PackDefaults {
  /** Is cash on delivery pre-selected in onboarding? Provisional outside Pakistan. */
  codDefault: boolean;
  /** Auto-order value limit in minor units of the country currency. null = no default, merchant must enter one. */
  autoOrderValueLimitMinor: number | null;
}

/** Country pack = data plus a small module (brief section 4). Adding a country never touches core code. */
export interface CountryPack {
  country: CountryDef;
  defaults: PackDefaults;
  normalizePhone(input: string): string | null;
}
