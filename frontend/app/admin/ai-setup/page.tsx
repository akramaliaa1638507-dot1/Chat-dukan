"use client";

import { useTranslation } from "@chatdukan/shared/i18n";
import { Agent } from "./agent";
import { Models } from "./models";
import { Prompts } from "./prompts";
import { Rates } from "./rates";
import { Routes } from "./routes";

/** Phase 268: AI models, routes and shared prompts. Set up in this order: a route needs a model, a prompt check needs a route. */
export default function AdminAiSetupPage() {
  const { t } = useTranslation();
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("adminAiSetup.title")}</h1>
      <p className="mt-2">{t("adminAiSetup.order")}</p>
      <Agent />
      <Models />
      <Rates />
      <Routes />
      <Prompts />
    </div>
  );
}
