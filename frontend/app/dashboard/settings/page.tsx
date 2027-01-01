"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { SettingsPanel } from "../../settings-panel";
import { ThemeSelect } from "../../theme-select";

export default function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.settings")}</h1>
      <ThemeSelect />
      <SettingsPanel />
    </div>
  );
}
