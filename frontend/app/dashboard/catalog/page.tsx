"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { CatalogPagePanel } from "../../catalog-page-panel";

export default function CatalogLinkPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("catalogPage.title")}</h1>
      <CatalogPagePanel />
    </div>
  );
}
