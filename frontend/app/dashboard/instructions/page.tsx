"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { InstructionsPanel } from "../../instructions-panel";

export default function InstructionsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("instructions.title")}</h1>
      <InstructionsPanel />
    </div>
  );
}
