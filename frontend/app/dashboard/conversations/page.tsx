"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { ConversationsPanel } from "../../conversations-panel";

export default function ConversationsPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("nav.conversations")}</h1>
      <ConversationsPanel />
    </div>
  );
}
