"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { MetaChatPanel } from "../../meta-chat-panel";

export default function MetaChatDashboardPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("metaChat.title")}</h1>
      <MetaChatPanel />
    </div>
  );
}
