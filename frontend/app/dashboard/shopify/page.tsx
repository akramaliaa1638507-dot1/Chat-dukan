"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { ShopifyPanel } from "../../shopify-panel";

export default function ShopifyDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("shopify.title")}</h1>
      <ShopifyPanel />
    </div>
  );
}
