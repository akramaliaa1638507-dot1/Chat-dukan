"use client";

import { buildBudgetRequest, LIMIT_AGENT_KINDS, microToInput } from "@chatdukan/shared";
import { useAdminAiShop, useChangeAdminAi } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

export const field = "mt-1 block w-full rounded border border-slate-300 p-2";
export const button = "mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50";
const KINDS = { customer_chat: "adminAi.customer_chat", merchant_assistant: "adminAi.merchant_assistant", logistics_exception: "adminAi.logistics_exception" } as const;
const PERIODS = { day: "adminAi.day", month: "adminAi.month" } as const;

/** Phase 247: the AI of one shop for our team: stop it, and set its budget. */
export function ShopAi({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const shop = useAdminAiShop(shopId);
  const change = useChangeAdminAi();
  const [reason, setReason] = useState("");
  const [agentKind, setAgentKind] = useState<keyof typeof KINDS>("customer_chat");
  const [period, setPeriod] = useState<keyof typeof PERIODS>("day");
  const [limit, setLimit] = useState("");
  const [perCall, setPerCall] = useState("");
  const [steps, setSteps] = useState("6");
  if (shop.isPending) return <p className="mt-3">{t("billing.loading")}</p>;
  if (shop.isError) return <p role="alert" className="mt-3 text-red-700">{errorMessage(shop.error)}</p>;
  const { hold, budgets, currency } = shop.data;
  const why = reason.trim();
  const blocked = change.isPending || why === "";
  const built = buildBudgetRequest({ agent_kind: agentKind, period, limit, perCall, steps });
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAi.shop")}</h2>
      <p>{hold ? `${t("adminAi.stopped")}: ${hold.reason}` : t("adminAi.noHold")}</p>
      <label className="mt-2 block">{t("adminAi.reason")}
        <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" className={button} disabled={blocked} onClick={() => change.mutate({ path: "hold", body: { shop_id: shopId, held: !hold, reason: why } })}>{hold ? t("adminAi.start") : t("adminAi.stop")}</button>

      <h2 className="mt-4 font-semibold">{t("adminAi.budgets")}</h2>
      {budgets.length === 0 && <p>{t("adminAi.noBudget")}</p>}
      <ul>
        {budgets.map((b) => <li key={`${b.agent_kind}-${b.period}`}>{t(KINDS[b.agent_kind])} · {t(PERIODS[b.period])}: <span dir="ltr">{microToInput(b.limit_micros)} {currency}</span>{b.locked && <> <span>({t("adminAi.locked")})</span> <button type="button" className={button} disabled={blocked} onClick={() => change.mutate({ path: "budget/release", body: { shop_id: shopId, agent_kind: b.agent_kind, period: b.period, reason: why } })}>{t("adminAi.release")}</button></>}</li>)}
      </ul>
      <label className="mt-2 block">{t("adminAi.agent")}
        <select className={field} value={agentKind} onChange={(e) => setAgentKind(e.target.value as keyof typeof KINDS)}>
          {LIMIT_AGENT_KINDS.map((k) => <option key={k} value={k}>{t(KINDS[k])}</option>)}
        </select>
      </label>
      <label className="mt-2 block">{t("adminAi.period")}
        <select className={field} value={period} onChange={(e) => setPeriod(e.target.value as keyof typeof PERIODS)}>
          <option value="day">{t("adminAi.day")}</option>
          <option value="month">{t("adminAi.month")}</option>
        </select>
      </label>
      <label className="mt-2 block">{t("adminAi.limit", { currency })}
        <input className={field} dir="ltr" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
      </label>
      <label className="mt-2 block">{t("adminAi.perCall")}
        <input className={field} dir="ltr" inputMode="decimal" value={perCall} onChange={(e) => setPerCall(e.target.value)} />
      </label>
      <label className="mt-2 block">{t("adminAi.steps")}
        <input className={field} dir="ltr" inputMode="numeric" maxLength={2} value={steps} onChange={(e) => setSteps(e.target.value)} />
      </label>
      {!built.ok && limit !== "" && perCall !== "" && <p className="mt-2 text-red-700">{t("adminAi.invalid")}</p>}
      <button type="button" className={button} disabled={blocked || !built.ok} onClick={() => { if (built.ok) change.mutate({ path: "budget", body: { ...built.value, shop_id: shopId, reason: why } }); }}>{t("adminAi.save")}</button>
      {change.isSuccess && <p role="status" className="mt-3">{t("adminAi.saved")}</p>}
      {change.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(change.error)}</p>}
    </div>
  );
}
