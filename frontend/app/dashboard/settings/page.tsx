"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { NavRows } from "../../nav-rows";
import { SettingsPanel } from "../../settings-panel";

export default function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.settings")}</h1>
      <NavRows keys={["instructions", "ai_limits", "privacy", "support_access"]} />
      <SettingsPanel />
    </div>
  );
}
