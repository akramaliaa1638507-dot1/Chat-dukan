"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { SettingsPanel } from "../../settings-panel";

export default function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.settings")}</h1>
      <SettingsPanel />
    </div>
  );
}
