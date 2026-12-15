"use client";

import { ASSISTANT_TOOL_CATALOG, canManageAssistant } from "@chatdukan/shared";
import type { AssistantSetupResponse, ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useAssistantSetup, useSetAssistant, useSetAssistantTool } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const STATUSES = ["active", "paused", "disabled"] as const;
const LEVELS = [0, 1] as const;
const toolText = (key: string): string => key.replace(".", "_");

/**
 * Assistant set-up (phase 126, old name 39A part 4c): switch the shop's assistant on, paused or off, choose how much it may do (read only, or read and draft) and give it
 * tools from a fixed list. Only for people with ai.manage; the server and the database check every change. Written, not run (brief item 447).
 */
export function AssistantSetupPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !canManageAssistant(activeShop.permissions)) return null;
  return <Setup shop={activeShop} />;
}

function Setup({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const setup = useAssistantSetup(shop.id);
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("assistantSetup.title")}</h2>
      <p>{t("assistantSetup.intro")}</p>
      {setup.isPending && <p>{t("assistantSetup.loading")}</p>}
      {setup.isError && <p role="alert" className="text-red-700">{errorMessage(setup.error)}</p>}
      {/* The key changes when the server's version of the assistant changes, so the form starts again from what the server holds. */}
      {setup.data && <SetupForm key={setup.data.assistant?.config_version ?? 0} shop={shop} data={setup.data} />}
    </section>
  );
}

function SetupForm({ shop, data }: { shop: ShopMembership; data: AssistantSetupResponse }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>(data.assistant?.status ?? "active");
  const [level, setLevel] = useState<(typeof LEVELS)[number]>(data.assistant?.autonomy_level === 0 ? 0 : 1);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const save = useSetAssistant(shop.id);
  const tool = useSetAssistantTool(shop.id);
  const exists = data.assistant !== null;
  const unchanged = data.assistant?.status === status && data.assistant?.autonomy_level === level;
  const failure = save.isError ? save.error : tool.isError ? tool.error : null;

  return (
    <div className="flex flex-col gap-4">
      {!exists && <p>{t("assistantSetup.notSetUp")}</p>}
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("assistantSetup.statusTitle")}</legend>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={`${plainButton} ${status === s ? "bg-slate-100 font-medium" : ""}`}>
              {t(`assistantSetup.statusName.${s}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("assistantSetup.levelTitle")}</legend>
        <div className="flex flex-wrap gap-2">
          {LEVELS.map((l) => (
            <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)} className={`${plainButton} ${level === l ? "bg-slate-100 font-medium" : ""}`}>
              {t(`assistantSetup.levelName.${l}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <button type="button" disabled={save.isPending || (exists && unchanged)} onClick={() => save.mutate({ status, autonomy_level: level })} className={button}>
        {save.isPending ? t("assistantSetup.saving") : t("assistantSetup.save")}
      </button>
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">{t("assistantSetup.toolsTitle")}</h3>
        {!exists && <p>{t("assistantSetup.setUpFirst")}</p>}
        <ul className="flex flex-col">
          {ASSISTANT_TOOL_CATALOG.map((c) => {
            const row = data.tools.find((x) => x.key === c.key);
            const on = row?.enabled ?? false;
            const hint = row?.usable ? t("assistantSetup.ready") : on ? (data.assistant?.status !== "active" ? t("assistantSetup.needsOn") : t("assistantSetup.needsLevel")) : null;
            return (
              <li key={c.key} className="flex items-center justify-between gap-3 border-t border-slate-200 py-2">
                <label className="flex flex-col">
                  <span>{t(`assistantSetup.tool.${toolText(c.key)}`)}</span>
                  <span className="text-xs text-slate-600">{t(`assistantSetup.risk.${c.risk_class}`)}{hint ? ` · ${hint}` : ""}</span>
                </label>
                <input type="checkbox" checked={on} disabled={!exists || tool.isPending} aria-label={t(`assistantSetup.tool.${toolText(c.key)}`)} onChange={(e) => tool.mutate({ toolKey: c.key, enabled: e.target.checked })} />
              </li>
            );
          })}
        </ul>
      </div>
      {failure && <p role="alert" className="text-red-700">{errorMessage(failure)}</p>}
    </div>
  );
}
