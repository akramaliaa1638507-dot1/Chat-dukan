"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { PrivacyPanel } from "../../privacy-panel";

export default function PrivacyPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.privacy")}</h1>
      <PrivacyPanel />
    </div>
  );
}
