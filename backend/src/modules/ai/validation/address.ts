/**
 * Address completeness (phase 27-2, docs/02 section 14 stage 4). PURE. The rule matches what is STORED (`customer_addresses`: country,
 * city and line1 are required; line2 and postal code are optional), so an address that passes here can be saved without a database error.
 * The rules are per country with a default, in code, so adding a country never touches this function. Provisional: the owner has not
 * confirmed them (brief item 289).
 */
export interface AddressDraft {
  city?: string | null;
  line1?: string | null;
  line2?: string | null;
  postal_code?: string | null;
}
export type AddressField = "city" | "line1";

export interface AddressRules {
  required: readonly AddressField[];
  /** Characters after trimming. A one-word "house" is not an address. */
  minChars: Readonly<Record<AddressField, number>>;
  maxChars: Readonly<Record<AddressField | "line2" | "postal_code", number>>;
}

const DEFAULT_RULES: AddressRules = {
  required: ["city", "line1"],
  minChars: { city: 2, line1: 5 },
  maxChars: { city: 100, line1: 200, line2: 200, postal_code: 20 },
};

/** Per country (ISO code). Only a country that needs something different is listed. Pakistan uses the default for now. */
const RULES_BY_COUNTRY: Readonly<Record<string, AddressRules>> = {};

export function addressRulesFor(country: string): AddressRules {
  const key = country.toUpperCase();
  return Object.prototype.hasOwnProperty.call(RULES_BY_COUNTRY, key)
    ? (RULES_BY_COUNTRY[key] as AddressRules)
    : DEFAULT_RULES;
}

export interface AddressCheck {
  complete: boolean;
  /** Required fields that are empty. */
  missing: AddressField[];
  /** Required fields that are there but too short to be an address. */
  tooShort: AddressField[];
  /** Fields over the stored length: the customer text is NOT cut silently. */
  tooLong: (AddressField | "line2" | "postal_code")[];
}

const clean = (v: string | null | undefined): string => (v ?? "").replace(/\s+/g, " ").trim();

export function checkAddress(draft: AddressDraft, rules: AddressRules): AddressCheck {
  const missing: AddressField[] = [];
  const tooShort: AddressField[] = [];
  for (const f of rules.required) {
    const v = clean(draft[f]);
    if (v === "") missing.push(f);
    else if (Array.from(v).length < rules.minChars[f]) tooShort.push(f);
  }
  const tooLong: AddressCheck["tooLong"] = [];
  for (const f of ["city", "line1", "line2", "postal_code"] as const)
    if (Array.from(clean(draft[f])).length > rules.maxChars[f]) tooLong.push(f);
  return {
    complete: missing.length === 0 && tooShort.length === 0 && tooLong.length === 0,
    missing,
    tooShort,
    tooLong,
  };
}
