"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { WebChatPanel } from "../../web-chat-panel";

export default function WebChatPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("web_chat.title")}</h1>
      <WebChatPanel />
    </div>
  );
}
