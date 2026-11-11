import i18next from "i18next";
import type { i18n } from "i18next";
import { createContext, createElement, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { ApiError } from "../api/client.js";
import { AuthFailure } from "../auth/failure.js";
import { UI_LANGUAGES, languageDirection, resolveUiLanguage } from "../registry/languages.js";
import type { Direction, LanguageDef } from "../registry/types.js";
import { resources } from "./resources/index.js";

export { useTranslation };
export type { Translations } from "./resources/index.js";

export function createI18n(language: string): i18n {
  // One instance per provider, never a global one: avoids language leaking between
  // server-rendered requests in Next.js.
  const instance = i18next.createInstance();
  void instance.init({
    lng: resolveUiLanguage(language),
    fallbackLng: "en",
    resources,
    defaultNS: "common",
    ns: ["common"],
    interpolation: { escapeValue: false },
    initImmediate: false,
  });
  return instance;
}

interface LanguageState {
  language: string;
  dir: Direction;
  supported: readonly LanguageDef[];
  setLanguage: (code: string) => void;
}

const LanguageContext = createContext<LanguageState | null>(null);

export function I18nProvider(props: { initialLanguage: string; children: ReactNode }) {
  const [instance] = useState(() => createI18n(props.initialLanguage));
  const [language, setLanguageState] = useState(() => resolveUiLanguage(props.initialLanguage));

  const setLanguage = useCallback(
    (code: string) => {
      const next = resolveUiLanguage(code);
      void instance.changeLanguage(next);
      setLanguageState(next);
    },
    [instance],
  );

  const value = useMemo<LanguageState>(
    () => ({ language, dir: languageDirection(language), supported: UI_LANGUAGES, setLanguage }),
    [language, setLanguage],
  );

  return createElement(
    I18nextProvider,
    { i18n: instance },
    createElement(LanguageContext.Provider, { value }, props.children),
  );
}

export function useLanguage(): LanguageState {
  const state = useContext(LanguageContext);
  if (!state) throw new Error("useLanguage must be used inside I18nProvider");
  return state;
}

/** Turns any error into text from the translation files, never raw server text (docs/02 section 18). */
export function useErrorMessage(): (error: unknown) => string {
  const { t } = useTranslation();
  return useCallback(
    (error: unknown) => {
      const code =
        error instanceof ApiError || error instanceof AuthFailure ? error.code : "network_error";
      return t(`errors.${code}`, { defaultValue: t("errors.unknown_error") });
    },
    [t],
  );
}
