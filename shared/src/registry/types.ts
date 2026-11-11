export type Direction = "ltr" | "rtl";

export interface CurrencyDef {
  /** ISO 4217 */
  code: string;
  /** Digits after the decimal point. Money is always stored as integer minor units. */
  minorUnit: 0 | 2 | 3;
  nameEn: string;
}

export interface LanguageDef {
  /** BCP 47 */
  code: string;
  nameEn: string;
  nameNative: string;
  direction: Direction;
  /** Do we ship UI translations for it? */
  uiStatus: "complete" | "none";
  /** Set from our own evaluation (brief 3.4). Nothing is "tested" yet. */
  aiSupportLevel: "tested" | "best_effort" | "none";
}

export type Rollout = "launch" | "later" | "needs_approval";

export interface CountryDef {
  /** ISO 3166-1 alpha-2 */
  code: string;
  nameEn: string;
  nameNative: string;
  /** Digits only, no plus */
  callingCode: string;
  currency: string;
  defaultLanguage: string;
  languages: readonly string[];
  timezones: readonly string[];
  /** null when a country has several zones and the merchant must choose */
  defaultTimezone: string | null;
  rollout: Rollout;
  /**
   * What the code knows. It never switches a country on. Enabling is a server decision
   * (database `countries.status`, today the ENABLED_COUNTRIES setting).
   */
  status: "design_only";
}
