"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { NavRows } from "../../nav-rows";

export default function ConnectionsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("appNav.connections")}</h1>
      <NavRows keys={["whatsapp", "web_chat", "meta_chat", "telegram", "email", "sms"]} />
      <NavRows keys={["shopify", "woocommerce", "google_sheets"]} />
    </div>
  );
}
