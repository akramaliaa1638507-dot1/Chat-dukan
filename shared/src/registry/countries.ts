import type { CountryDef } from "./types.js";

export const COUNTRIES = [
  { code: "PK", nameEn: "Pakistan", nameNative: "پاکستان", callingCode: "92", currency: "PKR", defaultLanguage: "ur", languages: ["ur", "en", "ur-Latn"], timezones: ["Asia/Karachi"], defaultTimezone: "Asia/Karachi", rollout: "launch", status: "design_only" },
  { code: "IN", nameEn: "India", nameNative: "भारत", callingCode: "91", currency: "INR", defaultLanguage: "hi", languages: ["hi", "en"], timezones: ["Asia/Kolkata"], defaultTimezone: "Asia/Kolkata", rollout: "later", status: "design_only" },
  { code: "SA", nameEn: "Saudi Arabia", nameNative: "المملكة العربية السعودية", callingCode: "966", currency: "SAR", defaultLanguage: "ar", languages: ["ar", "en"], timezones: ["Asia/Riyadh"], defaultTimezone: "Asia/Riyadh", rollout: "later", status: "design_only" },
  { code: "AE", nameEn: "United Arab Emirates", nameNative: "الإمارات العربية المتحدة", callingCode: "971", currency: "AED", defaultLanguage: "ar", languages: ["ar", "en"], timezones: ["Asia/Dubai"], defaultTimezone: "Asia/Dubai", rollout: "later", status: "design_only" },
  { code: "GB", nameEn: "United Kingdom", nameNative: "United Kingdom", callingCode: "44", currency: "GBP", defaultLanguage: "en", languages: ["en"], timezones: ["Europe/London"], defaultTimezone: "Europe/London", rollout: "later", status: "design_only" },
  { code: "US", nameEn: "United States", nameNative: "United States", callingCode: "1", currency: "USD", defaultLanguage: "en", languages: ["en"], timezones: ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"], defaultTimezone: null, rollout: "later", status: "design_only" },
  { code: "FR", nameEn: "France", nameNative: "France", callingCode: "33", currency: "EUR", defaultLanguage: "fr", languages: ["fr", "en"], timezones: ["Europe/Paris"], defaultTimezone: "Europe/Paris", rollout: "later", status: "design_only" },
  { code: "CN", nameEn: "China", nameNative: "中国", callingCode: "86", currency: "CNY", defaultLanguage: "zh-Hans", languages: ["zh-Hans"], timezones: ["Asia/Shanghai"], defaultTimezone: "Asia/Shanghai", rollout: "needs_approval", status: "design_only" },
  { code: "RU", nameEn: "Russia", nameNative: "Россия", callingCode: "7", currency: "RUB", defaultLanguage: "ru", languages: ["ru", "en"], timezones: ["Europe/Kaliningrad", "Europe/Moscow", "Asia/Yekaterinburg", "Asia/Novosibirsk", "Asia/Vladivostok"], defaultTimezone: null, rollout: "needs_approval", status: "design_only" },
  { code: "AF", nameEn: "Afghanistan", nameNative: "افغانستان", callingCode: "93", currency: "AFN", defaultLanguage: "ps", languages: ["ps", "prs", "en"], timezones: ["Asia/Kabul"], defaultTimezone: "Asia/Kabul", rollout: "needs_approval", status: "design_only" },
] as const satisfies readonly CountryDef[];

export type CountryCode = (typeof COUNTRIES)[number]["code"];

export function getCountry(code: string): CountryDef | undefined {
  return COUNTRIES.find((c) => c.code === code);
}

export function isCountryCode(code: string): code is CountryCode {
  return getCountry(code) !== undefined;
}
