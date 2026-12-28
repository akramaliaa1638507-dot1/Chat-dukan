"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { BillingPanel } from "../../billing-panel";

export default function BillingDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("billing.title")}</h1>
      <BillingPanel />
    </div>
  );
}
