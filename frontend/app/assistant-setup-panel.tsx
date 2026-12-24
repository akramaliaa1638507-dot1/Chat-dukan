"use client";

import {
  ASSISTANT_TOOL_CATALOG,
  canManageAssistant,
  limitCeilingOf,
  limitNamesOf,
  minorToText,
  parseCashText,
  parseCountText,
} from "@chatdukan/shared";
import type { AssistantSetupResponse, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop,
  useAssistantSetup,
  useSetAssistant,
  useSetAssistantTool,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const STATUSES = ["active", "paused", "disabled"] as const;
const LEVELS = [0, 1, 2, 3] as const;
const toolText = (key: string): string => key.replace(".", "_");
/** The text of a limit box by limit name: money, notes per day, handoffs per day, units per correction, or follow-ups per day (phases 132, 135, 137, 139, 142). */
const limitKey = (name: string, part: "Label" | "Hint"): string =>
  name === "max_amount_minor"
    ? `assistantSetup.limit${part}`
    : name === "max_notes_per_day"
      ? `assistantSetup.limit${part}Notes`
      : name === "max_units_per_correction"
        ? `assistantSetup.limit${part}Units`
        : name === "max_followups_per_day"
          ? `assistantSetup.limit${part}Followups`
          : `assistantSetup.limit${part}Handoffs`;

/**
 * Assistant set-up (phase 126, old name 39A part 4c): switch the shop's assistant on, paused or off, choose how much it may do (read only, read and draft, or act within a limit, level 2 since phase 132) and give it
 * tools from a fixed list. A tool with a limit (the refund request) is turned on together with the largest amount it may ask for. Only for people with ai.manage; the server and the database check every change. Written, not run (brief item 447).
 */
export function AssistantSetupPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !canManageAssistant(activeShop.permissions)
  )
    return null;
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
      {setup.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(setup.error)}
        </p>
      )}
      {/* The key changes when the server's version of the assistant changes, so the form starts again from what the server holds. */}
      {setup.data && (
        <SetupForm key={setup.data.assistant?.config_version ?? 0} shop={shop} data={setup.data} />
      )}
    </section>
  );
}

function SetupForm({ shop, data }: { shop: ShopMembership; data: AssistantSetupResponse }) {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>(
    data.assistant?.status ?? "active",
  );
  const [level, setLevel] = useState<(typeof LEVELS)[number]>(
    data.assistant?.autonomy_level === 0
      ? 0
      : data.assistant?.autonomy_level === 2
        ? 2
        : data.assistant?.autonomy_level === 3
          ? 3
          : 1,
  );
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
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
              className={`${plainButton} ${status === s ? "bg-slate-100 font-medium" : ""}`}
            >
              {t(`assistantSetup.statusName.${s}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("assistantSetup.levelTitle")}</legend>
        <div className="flex flex-wrap gap-2">
          {LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={level === l}
              onClick={() => setLevel(l)}
              className={`${plainButton} ${level === l ? "bg-slate-100 font-medium" : ""}`}
            >
              {t(`assistantSetup.levelName.${l}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <button
        type="button"
        disabled={save.isPending || (exists && unchanged)}
        onClick={() => save.mutate({ status, autonomy_level: level })}
        className={button}
      >
        {save.isPending ? t("assistantSetup.saving") : t("assistantSetup.save")}
      </button>
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">{t("assistantSetup.toolsTitle")}</h3>
        {!exists && <p>{t("assistantSetup.setUpFirst")}</p>}
        <ul className="flex flex-col">
          {ASSISTANT_TOOL_CATALOG.map((c) => {
            const row = data.tools.find((x) => x.key === c.key);
            const on = row?.enabled ?? false;
            const min = row?.min_autonomy ?? 0;
            const needsLevel = data.assistant !== null && data.assistant.autonomy_level < min;
            const hint = row?.usable
              ? t("assistantSetup.ready")
              : on
                ? data.assistant?.status !== "active"
                  ? t("assistantSetup.needsOn")
                  : needsLevel
                    ? t(
                        min >= 3
                          ? "assistantSetup.needsLevel3"
                          : min >= 2
                            ? "assistantSetup.needsLevel2"
                            : "assistantSetup.needsLevel",
                      )
                    : t("assistantSetup.needsLimit")
                : null;
            const name = t(`assistantSetup.tool.${toolText(c.key)}`);
            if (limitNamesOf(c.key).length > 0) {
              return (
                <LimitedToolRow
                  key={c.key}
                  toolKey={c.key}
                  name={name}
                  riskText={t(`assistantSetup.risk.${c.risk_class}`)}
                  hint={hint}
                  on={on}
                  limitName={limitNamesOf(c.key)[0] ?? ""}
                  stored={row?.limits[limitNamesOf(c.key)[0] ?? ""] ?? null}
                  currency={data.currency}
                  exists={exists}
                  busy={tool.isPending}
                  onTurnOff={() => tool.mutate({ toolKey: c.key, enabled: false })}
                  onSave={(value) =>
                    tool.mutate({
                      toolKey: c.key,
                      enabled: true,
                      limits: { [limitNamesOf(c.key)[0] ?? ""]: value },
                    })
                  }
                />
              );
            }
            return (
              <li
                key={c.key}
                className="flex items-center justify-between gap-3 border-t border-slate-200 py-2"
              >
                <label className="flex flex-col">
                  <span>{name}</span>
                  <span className="text-xs text-slate-600">
                    {t(`assistantSetup.risk.${c.risk_class}`)}
                    {hint ? ` · ${hint}` : ""}
                  </span>
                </label>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!exists || tool.isPending}
                  aria-label={name}
                  onChange={(e) => tool.mutate({ toolKey: c.key, enabled: e.target.checked })}
                />
              </li>
            );
          })}
        </ul>
      </div>
      {failure && (
        <p role="alert" className="text-red-700">
          {errorMessage(failure)}
        </p>
      )}
    </div>
  );
}

/**
 * A tool with a limit (phase 132). The checkbox turns it on or off; the amount box is shown while the tool is on or being turned on. Turning on or changing the limit is one
 * save with the amount; turning off sends only `enabled: false` (the server clears the limit). The person types whole currency units; the shared helper makes minor units.
 */
function LimitedToolRow(p: {
  toolKey: string;
  name: string;
  riskText: string;
  hint: string | null;
  on: boolean;
  limitName: string;
  stored: number | null;
  currency: string | null;
  exists: boolean;
  busy: boolean;
  onTurnOff: () => void;
  onSave: (value: number) => void;
}) {
  const { t } = useTranslation();
  const isMoney = p.limitName === "max_amount_minor";
  const [wantOn, setWantOn] = useState(p.on);
  const [text, setText] = useState(
    p.stored === null
      ? ""
      : isMoney
        ? p.currency
          ? minorToText(p.stored, p.currency)
          : ""
        : String(p.stored),
  );
  const [bad, setBad] = useState(false);
  const open = p.on || wantOn;
  const save = (): void => {
    const value = isMoney
      ? p.currency
        ? parseCashText(text, p.currency)
        : null
      : parseCountText(text, limitCeilingOf(p.limitName));
    if (value === null || value < 1) {
      setBad(true);
      return;
    }
    setBad(false);
    p.onSave(value);
  };
  return (
    <li className="flex flex-col gap-2 border-t border-slate-200 py-2">
      <div className="flex items-center justify-between gap-3">
        <label className="flex flex-col">
          <span>{p.name}</span>
          <span className="text-xs text-slate-600">
            {p.riskText}
            {p.hint ? ` · ${p.hint}` : ""}
          </span>
        </label>
        <input
          type="checkbox"
          checked={open}
          disabled={!p.exists || p.busy}
          aria-label={p.name}
          onChange={(e) => {
            setWantOn(e.target.checked);
            setBad(false);
            if (!e.target.checked && p.on) p.onTurnOff();
          }}
        />
      </div>
      {open && (
        <div className="flex flex-col gap-1">
          <label className="text-xs text-slate-600" htmlFor={`limit-${p.toolKey}`}>
            {t(limitKey(p.limitName, "Label"))}
            {isMoney && p.currency ? ` (${p.currency})` : ""}
          </label>
          {isMoney && !p.currency && (
            <p className="text-xs">{t("assistantSetup.limitNoCurrency")}</p>
          )}
          <input
            id={`limit-${p.toolKey}`}
            type="text"
            inputMode="decimal"
            value={text}
            disabled={isMoney && !p.currency}
            onChange={(e) => {
              setText(e.target.value);
              setBad(false);
            }}
            className="rounded border border-slate-300 px-2 py-1"
          />
          {bad && (
            <p role="alert" className="text-red-700">
              {t("assistantSetup.limitBad")}
            </p>
          )}
          <p className="text-xs text-slate-600">{t(limitKey(p.limitName, "Hint"))}</p>
          <button
            type="button"
            disabled={p.busy || (isMoney && !p.currency)}
            onClick={save}
            className="self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
          >
            {t("assistantSetup.limitSave")}
          </button>
        </div>
      )}
    </li>
  );
}
