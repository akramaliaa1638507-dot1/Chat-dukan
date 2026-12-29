"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { AssistantPanel } from "../../assistant-panel";
import { CustomerChatPanel } from "../../customer-chat-panel";
import { AssistantSetupPanel } from "../../assistant-setup-panel";
import { MemoryPanel } from "../../memory-panel";
import { ProposalsPanel } from "../../proposals-panel";

export default function AssistantPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold">{t("aiAssistant.title")}</h1>
      <CustomerChatPanel />
      <AssistantSetupPanel />
      <ProposalsPanel />
      <AssistantPanel />
      <MemoryPanel />
    </div>
  );
}
