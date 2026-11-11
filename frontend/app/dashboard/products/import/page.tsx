"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { ImportPanel } from "../../../import-panel";

export default function ImportProductsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("import.title")}</h1>
      <ImportPanel />
    </div>
  );
}
