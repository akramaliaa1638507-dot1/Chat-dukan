"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { RefundAdvicePanel } from "../../refund-advice-panel";

export default function RefundAdvicePage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("recommendations.title")}</h1>
      <RefundAdvicePanel />
    </div>
  );
}
