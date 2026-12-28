"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { SmsPanel } from "../../sms-panel";

export default function SmsDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("sms.title")}</h1>
      <SmsPanel />
    </div>
  );
}
