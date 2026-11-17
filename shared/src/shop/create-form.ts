import { getCountry } from "../registry/countries.js";
import { getMerchantDefaults } from "../registry/defaults.js";
import { createShopRequestSchema } from "../schemas/shop.js";
import type { CreateShopRequest } from "../schemas/shop.js";

export interface TimezoneChoices {
  zones: readonly string[];
  /** null when the merchant must choose (country with several zones) */
  defaultZone: string | null;
}

/** Time zones the form may offer for a country. Suggestion only: the server validates again. */
export function timezoneChoices(countryCode: string): TimezoneChoices {
  const country = getCountry(countryCode);
  return {
    zones: country?.timezones ?? [],
    defaultZone: getMerchantDefaults(countryCode)?.timezone ?? null,
  };
}

export type CreateShopFormResult =
  { ok: true; value: CreateShopRequest } | { ok: false; field: "name" | "country" | "timezone" };

/**
 * Same checking for web and mobile. The server repeats every check (never trust the client);
 * this only gives the person a quick, translated answer.
 */
export function validateCreateShopForm(input: {
  name: string;
  country: string | null;
  timezone: string | null;
}): CreateShopFormResult {
  if (!input.country || !getCountry(input.country)) return { ok: false, field: "country" };
  const base = createShopRequestSchema.safeParse({
    name: input.name,
    business_country: input.country,
  });
  if (!base.success) return { ok: false, field: "name" };

  const choices = timezoneChoices(input.country);
  if (choices.defaultZone === null && !input.timezone) return { ok: false, field: "timezone" };
  const timezone =
    input.timezone && choices.zones.includes(input.timezone) ? input.timezone : undefined;
  if (choices.defaultZone === null && !timezone) return { ok: false, field: "timezone" };
  return { ok: true, value: timezone ? { ...base.data, timezone } : base.data };
}
