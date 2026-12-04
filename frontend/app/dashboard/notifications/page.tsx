"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { NotificationsPanel } from "../../notifications-panel";

export default function NotificationsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("nav.notifications")}</h1>
      <NotificationsPanel />
    </div>
  );
}
