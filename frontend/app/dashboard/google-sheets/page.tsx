"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { GoogleSheetsPanel } from "../../google-sheets-panel";

export default function GoogleSheetsDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("googleSheets.title")}</h1>
      <GoogleSheetsPanel />
    </div>
  );
}
