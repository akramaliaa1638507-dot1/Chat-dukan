"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { CustomersPanel } from "../../customers-panel";

export default function CustomersPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("nav.customers")}</h1>
      <CustomersPanel />
    </div>
  );
}
