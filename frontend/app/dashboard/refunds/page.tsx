"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { RefundsPanel } from "../../refunds-panel";

export default function RefundsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("refunds.title")}</h1>
      <RefundsPanel />
    </div>
  );
}
