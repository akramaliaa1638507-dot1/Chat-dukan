"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { TelegramPanel } from "../../telegram-panel";

export default function TelegramPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("telegram.title")}</h1>
      <TelegramPanel />
    </div>
  );
}
