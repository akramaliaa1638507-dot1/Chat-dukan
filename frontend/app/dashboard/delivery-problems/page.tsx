"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { DeliveryProblemsPanel } from "../../delivery-problems-panel";

export default function DeliveryProblemsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("deliveryProblems.title")}</h1>
      <DeliveryProblemsPanel />
    </div>
  );
}
