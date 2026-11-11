"use client";

import { detectUiLanguage } from "@chatdukan/shared";
import { useLanguage } from "@chatdukan/shared/i18n";
import { useEffect } from "react";

/** Keeps <html lang dir> in sync with the chosen language, and suggests a language once on first load. */
export function DocumentDirection() {
  const { language, dir, setLanguage } = useLanguage();

  useEffect(() => {
    setLanguage(detectUiLanguage(navigator.languages));
    // Run once on first load only.
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
  }, [language, dir]);

  return null;
}
