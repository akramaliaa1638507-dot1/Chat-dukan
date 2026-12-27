"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { WooCommercePanel } from "../../woocommerce-panel";

export default function WooCommerceDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("woocommerce.title")}</h1>
      <WooCommercePanel />
    </div>
  );
}
