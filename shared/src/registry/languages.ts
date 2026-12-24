import type { Direction, LanguageDef } from "./types.js";

export const LANGUAGES = [
  {
    code: "en",
    nameEn: "English",
    nameNative: "English",
    direction: "ltr",
    uiStatus: "complete",
    aiSupportLevel: "best_effort",
  },
  {
    code: "ur",
    nameEn: "Urdu",
    nameNative: "اردو",
    direction: "rtl",
    uiStatus: "complete",
    aiSupportLevel: "best_effort",
  },
  {
    code: "ur-Latn",
    nameEn: "Roman Urdu",
    nameNative: "Roman Urdu",
    direction: "ltr",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "hi",
    nameEn: "Hindi",
    nameNative: "हिन्दी",
    direction: "ltr",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "ar",
    nameEn: "Arabic",
    nameNative: "العربية",
    direction: "rtl",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "fr",
    nameEn: "French",
    nameNative: "Français",
    direction: "ltr",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "zh-Hans",
    nameEn: "Chinese (Simplified)",
    nameNative: "简体中文",
    direction: "ltr",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "ru",
    nameEn: "Russian",
    nameNative: "Русский",
    direction: "ltr",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "ps",
    nameEn: "Pashto",
    nameNative: "پښتو",
    direction: "rtl",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
  {
    code: "prs",
    nameEn: "Dari",
    nameNative: "دری",
    direction: "rtl",
    uiStatus: "none",
    aiSupportLevel: "best_effort",
  },
] as const satisfies readonly LanguageDef[];

export type LanguageCode = (typeof LANGUAGES)[number]["code"];

export const DEFAULT_UI_LANGUAGE = "en";

/** Languages the apps can display today (translation files exist). */
export const UI_LANGUAGES: readonly LanguageDef[] = LANGUAGES.filter(
  (l) => l.uiStatus === "complete",
);

export function getLanguage(code: string): LanguageDef | undefined {
  return LANGUAGES.find((l) => l.code === code);
}

export function languageDirection(code: string): Direction {
  return getLanguage(code)?.direction ?? "ltr";
}

/** A language we can show the UI in, or English. */
export function resolveUiLanguage(code: string): string {
  return UI_LANGUAGES.find((l) => l.code === code)?.code ?? DEFAULT_UI_LANGUAGE;
}

/**
 * Suggests a UI language from device or browser language tags.
 * This is only a suggestion. It never decides country, payments or legal rules (brief 3.1).
 */
export function detectUiLanguage(candidates: readonly string[]): string {
  for (const raw of candidates) {
    const tag = raw.trim().toLowerCase().replace("_", "-");
    const exact = UI_LANGUAGES.find((l) => l.code.toLowerCase() === tag);
    if (exact) return exact.code;
    const primary = tag.split("-")[0];
    const byPrimary = UI_LANGUAGES.find((l) => l.code.toLowerCase() === primary);
    if (byPrimary) return byPrimary.code;
  }
  return DEFAULT_UI_LANGUAGE;
}
