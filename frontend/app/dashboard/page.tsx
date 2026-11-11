"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { ShopPanel } from "../shop-panel";

/** Home: the shop list (choose or create a shop). More cards come with the phases that build them. */
export default function DashboardHome() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.homeTitle")}</h1>
      <ShopPanel />
    </div>
  );
}
