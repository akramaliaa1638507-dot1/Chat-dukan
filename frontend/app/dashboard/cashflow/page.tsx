"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { CashflowPanel } from "../../cashflow-panel";

export default function CashflowPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("cashflow.title")}</h1>
      <CashflowPanel />
    </div>
  );
}
