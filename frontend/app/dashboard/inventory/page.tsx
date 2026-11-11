"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { InventoryPanel } from "../../inventory-panel";

export default function InventoryPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.inventory")}</h1>
      <InventoryPanel />
    </div>
  );
}
