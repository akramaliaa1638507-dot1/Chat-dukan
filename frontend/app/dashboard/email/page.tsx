"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { EmailAddressPanel } from "../../email-address-panel";

export default function EmailDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("emailAddress.title")}</h1>
      <EmailAddressPanel />
    </div>
  );
}
