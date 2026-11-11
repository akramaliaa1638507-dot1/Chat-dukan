import type { CurrencyDef } from "./types.js";

export const CURRENCIES = [
  { code: "PKR", minorUnit: 2, nameEn: "Pakistani rupee" },
  { code: "INR", minorUnit: 2, nameEn: "Indian rupee" },
  { code: "SAR", minorUnit: 2, nameEn: "Saudi riyal" },
  { code: "AED", minorUnit: 2, nameEn: "UAE dirham" },
  { code: "GBP", minorUnit: 2, nameEn: "Pound sterling" },
  { code: "USD", minorUnit: 2, nameEn: "US dollar" },
  { code: "EUR", minorUnit: 2, nameEn: "Euro" },
  { code: "CNY", minorUnit: 2, nameEn: "Chinese yuan" },
  { code: "RUB", minorUnit: 2, nameEn: "Russian ruble" },
  { code: "AFN", minorUnit: 2, nameEn: "Afghan afghani" },
] as const satisfies readonly CurrencyDef[];

export type CurrencyCode = (typeof CURRENCIES)[number]["code"];

export function getCurrency(code: string): CurrencyDef | undefined {
  return CURRENCIES.find((c) => c.code === code);
}

export function isCurrencyCode(code: string): code is CurrencyCode {
  return getCurrency(code) !== undefined;
}
