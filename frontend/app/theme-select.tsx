"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useState } from "react";
import { readThemeChoice, saveThemeChoice, THEME_CHOICES } from "../lib/theme";
import type { ThemeChoice } from "../lib/theme";

export function ThemeSelect() {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<ThemeChoice>("light");
  useEffect(() => setChoice(readThemeChoice()), []);

  return (
    <fieldset className="mt-6 flex flex-col gap-2 text-sm">
      <legend className="font-semibold">{t("theme.title")}</legend>
      {THEME_CHOICES.map((c) => (
        <label key={c} className={`flex items-center gap-3 rounded-xl border p-3 ${choice === c ? "border-slate-900 bg-slate-100" : "border-slate-200"}`}>
          <input
            type="radio"
            name="theme"
            checked={choice === c}
            onChange={() => {
              setChoice(c);
              saveThemeChoice(c);
            }}
          />
          <span className="flex flex-col">
            <strong>{t(`theme.${c}`)}</strong>
            {c === "auto" && <span className="text-slate-500">{t("theme.autoNote")}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
