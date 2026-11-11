import { getCurrency } from "./currencies.js";

export interface Money {
  amount_minor: number;
  currency: string;
}

/**
 * For DISPLAY only. Stored and calculated money stays in integer minor units.
 * Output text can differ between devices (ICU data), so never parse it back.
 */
export function formatMoney(money: Money, locale: string): string {
  const currency = getCurrency(money.currency);
  if (!currency) throw new Error(`Unknown currency: ${money.currency}`);
  const value = money.amount_minor / 10 ** currency.minorUnit;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currency.code,
    minimumFractionDigits: currency.minorUnit,
    maximumFractionDigits: currency.minorUnit,
  }).format(value);
}
