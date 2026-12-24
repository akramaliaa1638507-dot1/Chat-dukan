"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { DeliveriesPanel } from "../../deliveries-panel";

export default function DeliveriesPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("nav.deliveries")}</h1>
      <DeliveriesPanel />
    </div>
  );
}
