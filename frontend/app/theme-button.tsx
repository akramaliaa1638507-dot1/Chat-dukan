"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useState } from "react";
import { readThemeChoice, saveThemeChoice, THEME_CHOICES, THEME_EVENT } from "../lib/theme";
import type { ThemeChoice } from "../lib/theme";

const ICONS: Record<ThemeChoice, string> = { light: "☀", dark: "☾", auto: "◐" };

/** One tap in the frame of every page: light, dark, auto (phase 289). */
export function ThemeButton() {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<ThemeChoice>("light");
  useEffect(() => {
    const read = () => setChoice(readThemeChoice());
    read();
    window.addEventListener(THEME_EVENT, read);
    return () => window.removeEventListener(THEME_EVENT, read);
  }, []);
  const next = THEME_CHOICES[(THEME_CHOICES.indexOf(choice) + 1) % THEME_CHOICES.length] as ThemeChoice;

  return (
    <button
      type="button"
      onClick={() => saveThemeChoice(next)}
      aria-label={`${t("theme.title")}: ${t(`theme.${choice}`)}`}
      className="rounded-lg border border-slate-300 px-3 py-1 text-sm"
    >
      <span aria-hidden="true">{ICONS[choice]}</span> {t(`theme.${choice}`)}
    </button>
  );
}
