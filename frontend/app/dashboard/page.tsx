"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { HomeOverview } from "../home-overview";
import { ShopPanel } from "../shop-panel";

/** Home: the money and shortcuts (phase 288), then the shop list (choose or create a shop). */
export default function DashboardHome() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.homeTitle")}</h1>
      <HomeOverview />
      <ShopPanel />
    </div>
  );
}
