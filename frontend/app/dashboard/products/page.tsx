"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { ProductsPanel } from "../../product-panel";

export default function ProductsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("nav.products")}</h1>
      <ProductsPanel />
    </div>
  );
}
