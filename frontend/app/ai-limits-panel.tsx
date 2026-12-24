"use client";

import type {
  Budget,
  BudgetForm,
  BudgetFormError,
  ShopMembership,
  SwitchTarget,
} from "@chatdukan/shared";
import {
  LIMIT_AGENT_KINDS,
  LIMIT_PERIODS,
  buildBudgetRequest,
  formatMicro,
  microToInput,
  switchViews,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useAiBudgets,
  useAiSwitches,
  useAiUsage,
  useSetAiBudget,
  useSetAiSwitch,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const button = "rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const input = "rounded border border-slate-300 px-2 py-1";
const DAY_CHOICES = [7, 30, 90] as const;
const EMPTY_FORM: BudgetForm = {
  agent_kind: "customer_chat",
  period: "day",
  limit: "",
  perCall: "",
  steps: "5",
};

/** AI cost, pause switches and spending limits of the active shop (phase 33-3A). Needs ai.manage; the server decides again on every call. */
export function AiLimitsPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || !activeShop.permissions.includes("ai.manage")) return null;
  return <AiLimits shop={activeShop} />;
}

function AiLimits({ shop }: { shop: ShopMembership }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [days, setDays] = useState<number>(30);
  const usage = useAiUsage(shop.id, days);
  const budgets = useAiBudgets(shop.id);
  const switches = useAiSwitches(shop.id);
  const setSwitch = useSetAiSwitch(shop.id);
  const setBudget = useSetAiBudget(shop.id);

  const [asking, setAsking] = useState<SwitchTarget | null>(null);
  const [reason, setReason] = useState("");
  const [form, setForm] = useState<BudgetForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<BudgetFormError | null>(null);
  const [saved, setSaved] = useState(false);

  if (usage.isPending || budgets.isPending || switches.isPending)
    return <p className="mt-6 text-sm">{t("aiLimits.loading")}</p>;
  const failed = usage.error ?? budgets.error ?? switches.error;
  if (failed)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(failed)}
      </p>
    );
  if (!usage.data || !budgets.data || !switches.data) return null;

  const currency = budgets.data.currency ?? usage.data.currency;
  const money = (micro: number) => formatMicro(micro, currency);
  const views = switchViews(switches.data.switches);
  const wholePaused = views.find((v) => v.target === "all")?.paused === true;
  const statusName = (s: string): string =>
    s in STATUS_KEYS ? t(`aiLimits.status.${s as keyof typeof STATUS_KEYS}`) : s;

  const toggle = (target: SwitchTarget, pause: boolean) => {
    const agent_kind = target === "all" ? null : target;
    if (pause) {
      if (asking !== target) return setAsking(target);
      if (reason.trim().length === 0) return;
      return setSwitch.mutate(
        { agent_kind, state: "blocked", reason: reason.trim() },
        {
          onSuccess: () => {
            setAsking(null);
            setReason("");
          },
        },
      );
    }
    setSwitch.mutate({ agent_kind, state: "released", reason: t("aiLimits.resumeReason") });
  };

  const edit = (b: Budget) => {
    setSaved(false);
    setFormError(null);
    setForm({
      agent_kind: b.agent_kind,
      period: b.period,
      limit: microToInput(b.limit_micros),
      perCall: microToInput(b.max_run_micros),
      steps: String(b.max_steps),
    });
  };
  const save = () => {
    setSaved(false);
    const built = buildBudgetRequest(form);
    if (!built.ok) return setFormError(built.error);
    setFormError(null);
    setBudget.mutate(built.value, { onSuccess: () => setSaved(true) });
  };

  return (
    <div className="mt-6 flex flex-col gap-8 text-sm">
      <p className="text-slate-600">
        {currency ? t("aiLimits.currencyNote", { currency }) : t("aiLimits.noCurrency")}
      </p>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t("aiLimits.usageTitle")}</h2>
        <label className="flex items-center gap-2">
          <span>{t("aiLimits.daysLabel")}</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={input}>
            {DAY_CHOICES.map((d) => (
              <option key={d} value={d}>
                {t("aiLimits.days", { days: d })}
              </option>
            ))}
          </select>
        </label>
        {usage.data.total_runs === 0 ? (
          <p>{t("aiLimits.noUsage")}</p>
        ) : (
          <>
            <p>
              <span className="font-medium">{t("aiLimits.total")}:</span>{" "}
              {money(usage.data.total_cost_micro)}{" "}
              <span className="text-slate-600">
                ({t("aiLimits.runsCount", { count: usage.data.total_runs })})
              </span>
            </p>
            <h3 className="font-medium">{t("aiLimits.byKind")}</h3>
            <ul className="flex flex-col gap-1">
              {usage.data.by_kind.map((k) => (
                <li key={k.agent_kind}>
                  {kindName(t, k.agent_kind)}: {money(k.cost_micro)}{" "}
                  <span className="text-slate-600">
                    ({t("aiLimits.runsCount", { count: k.runs })})
                  </span>
                </li>
              ))}
            </ul>
            <h3 className="font-medium">{t("aiLimits.byStatus")}</h3>
            <ul className="flex flex-col gap-1">
              {usage.data.by_status.map((s) => (
                <li key={s.status}>
                  {statusName(s.status)}: {s.runs}
                </li>
              ))}
            </ul>
            <h3 className="font-medium">{t("aiLimits.byDay")}</h3>
            <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
              {usage.data.by_day.map((d) => (
                <li key={d.day}>
                  {d.day}: {money(d.cost_micro)} <span className="text-slate-600">({d.runs})</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("aiLimits.switchesTitle")}</h2>
        {wholePaused && <p>{t("aiLimits.pausedWhole")}</p>}
        <ul className="flex flex-col gap-3">
          {views.map((v) => (
            <li key={v.target} className="flex flex-col gap-1 rounded border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{kindName(t, v.target)}</span>
                <span>{v.paused ? t("aiLimits.paused") : t("aiLimits.running")}</span>
              </div>
              {v.paused && v.byItself && (
                <p className="text-amber-800">{t("aiLimits.pausedByItself")}</p>
              )}
              {v.paused && v.reason !== "" && (
                <p className="whitespace-pre-wrap break-words text-slate-600">{v.reason}</p>
              )}
              {asking === v.target && !v.paused && (
                <label className="flex flex-col gap-1">
                  <span>{t("aiLimits.pauseReason")}</span>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={300}
                    className={input}
                  />
                </label>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={
                    setSwitch.isPending ||
                    (asking === v.target && !v.paused && reason.trim().length === 0)
                  }
                  onClick={() => toggle(v.target, !v.paused)}
                  className={v.paused ? button : plainButton}
                >
                  {v.paused
                    ? t("aiLimits.resume")
                    : asking === v.target
                      ? t("aiLimits.confirmPause")
                      : t("aiLimits.pause")}
                </button>
                {asking === v.target && !v.paused && (
                  <button
                    type="button"
                    onClick={() => {
                      setAsking(null);
                      setReason("");
                    }}
                    className={plainButton}
                  >
                    {t("aiLimits.cancel")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {setSwitch.isError && (
          <p role="alert" className="text-red-700">
            {errorMessage(setSwitch.error)}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("aiLimits.budgetsTitle")}</h2>
        {budgets.data.budgets.length === 0 ? (
          <p>{t("aiLimits.noBudgets")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {budgets.data.budgets.map((b) => (
              <li key={b.id} className="flex flex-col gap-1 rounded border border-slate-200 p-3">
                <span className="font-medium">
                  {kindName(t, b.agent_kind)}, {t(`aiLimits.period.${b.period}`)}
                </span>
                <span>
                  {t("aiLimits.spent")}: {money(b.spent_micros)} / {t("aiLimits.limit")}:{" "}
                  {money(b.limit_micros)}
                </span>
                <span>
                  {t("aiLimits.perCall")}: {money(b.max_run_micros)}. {t("aiLimits.steps")}:{" "}
                  {b.max_steps}
                </span>
                <div>
                  <button type="button" onClick={() => edit(b)} className={plainButton}>
                    {t("aiLimits.edit")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <h3 className="font-medium">{t("aiLimits.formTitle")}</h3>
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            <span>{t("aiLimits.assistant")}</span>
            <select
              value={form.agent_kind}
              onChange={(e) =>
                setForm({ ...form, agent_kind: e.target.value as BudgetForm["agent_kind"] })
              }
              className={input}
            >
              {LIMIT_AGENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {kindName(t, k)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span>{t("aiLimits.periodLabel")}</span>
            <select
              value={form.period}
              onChange={(e) => setForm({ ...form, period: e.target.value as BudgetForm["period"] })}
              className={input}
            >
              {LIMIT_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {t(`aiLimits.period.${p}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span>{t("aiLimits.limit")}</span>
            <input
              inputMode="decimal"
              value={form.limit}
              onChange={(e) => setForm({ ...form, limit: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>{t("aiLimits.perCall")}</span>
            <input
              inputMode="decimal"
              value={form.perCall}
              onChange={(e) => setForm({ ...form, perCall: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>{t("aiLimits.steps")}</span>
            <input
              inputMode="numeric"
              value={form.steps}
              onChange={(e) => setForm({ ...form, steps: e.target.value })}
              className={input}
            />
          </label>
          <p className="text-slate-600">{t("aiLimits.moneyHelp")}</p>
          {formError && (
            <p role="alert" className="text-red-700">
              {t(`aiLimits.errors.${formError}`)}
            </p>
          )}
          {setBudget.isError && (
            <p role="alert" className="text-red-700">
              {errorMessage(setBudget.error)}
            </p>
          )}
          {saved && <p role="status">{t("aiLimits.saved")}</p>}
          <div>
            <button type="button" disabled={setBudget.isPending} onClick={save} className={button}>
              {t("aiLimits.save")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

const STATUS_KEYS = {
  ok: 1,
  blocked: 1,
  over_budget: 1,
  scope_denied: 1,
  no_route: 1,
  no_prompt: 1,
  provider_failed: 1,
  bad_output: 1,
} as const;
const KIND_KEYS = { all: 1, customer_chat: 1, merchant_assistant: 1 } as const;

function kindName(t: (key: never) => string, kind: string): string {
  const tr = t as unknown as (key: string) => string;
  return kind in KIND_KEYS ? tr(`aiLimits.kind.${kind}`) : kind;
}
