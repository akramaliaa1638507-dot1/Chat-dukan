"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { WhatsAppPanel } from "../../whatsapp-panel";
import { WhatsAppTemplatesPanel } from "../../whatsapp-templates-panel";

export default function WhatsAppPage() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">{t("whatsapp.title")}</h1>
      <WhatsAppPanel />
      <WhatsAppTemplatesPanel />
    </div>
  );
}
