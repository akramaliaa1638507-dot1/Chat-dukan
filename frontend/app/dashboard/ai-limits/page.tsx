"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { AiLimitsPanel } from "../../ai-limits-panel";

export default function AiLimitsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("aiLimits.title")}</h1>
      <AiLimitsPanel />
    </div>
  );
}
