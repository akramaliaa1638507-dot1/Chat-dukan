"use client";

import { buildBudgetRequest, microToInput } from "@chatdukan/shared";
import { useAdminAiCompanyBudget, useChangeAdminAi } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { button, field } from "./shop-ai";

const PERIODS = { day: "adminAi.day", month: "adminAi.month" } as const;

/** Phase 249: the budget of our own company AI. Money is USD. */
export function CompanyBudget() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminAiCompanyBudget();
  const change = useChangeAdminAi();
  const [reason, setReason] = useState("");
  const [period, setPeriod] = useState<keyof typeof PERIODS>("day");
  const [limit, setLimit] = useState("");
  const [perCall, setPerCall] = useState("");
  const [steps, setSteps] = useState("6");
  if (list.isPending) return <p className="mt-6">{t("billing.loading")}</p>;
  if (list.isError) return <p role="alert" className="mt-6 text-red-700">{errorMessage(list.error)}</p>;
  // The shared form check wants a shop agent kind; it is dropped from the request below.
  const built = buildBudgetRequest({ agent_kind: "customer_chat", period, limit, perCall, steps });
  const save = () => {
    if (!built.ok) return;
    const { limit_micros, max_run_micros, max_steps } = built.value;
    change.mutate({ path: "company-budget", body: { period, limit_micros, max_run_micros, max_steps, reason: reason.trim() } });
  };
  return (
    <section className="mt-6 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminAi.company")}</h2>
      {list.data.budgets.length === 0 && <p>{t("adminAi.noCompanyBudget")}</p>}
      <ul>
        {list.data.budgets.map((b) => <li key={b.period}>{t(PERIODS[b.period])}: <span dir="ltr">{microToInput(b.limit_micros)} USD</span>, {t("adminAi.spent")}: <span dir="ltr">{microToInput(b.spent_micros)} USD</span></li>)}
      </ul>
      <label className="mt-2 block">{t("adminAi.period")}
        <select className={field} value={period} onChange={(e) => setPeriod(e.target.value as keyof typeof PERIODS)}>
          <option value="day">{t("adminAi.day")}</option>
          <option value="month">{t("adminAi.month")}</option>
        </select>
      </label>
      <label className="mt-2 block">{t("adminAi.limitUsd")}
        <input className={field} dir="ltr" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
      </label>
      <label className="mt-2 block">{t("adminAi.perCall")}
        <input className={field} dir="ltr" inputMode="decimal" value={perCall} onChange={(e) => setPerCall(e.target.value)} />
      </label>
      <label className="mt-2 block">{t("adminAi.steps")}
        <input className={field} dir="ltr" inputMode="numeric" maxLength={2} value={steps} onChange={(e) => setSteps(e.target.value)} />
      </label>
      <label className="mt-2 block">{t("adminAi.reason")}
        <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {!built.ok && limit !== "" && perCall !== "" && <p className="mt-2 text-red-700">{t("adminAi.invalid")}</p>}
      <button type="button" className={button} disabled={change.isPending || !built.ok || reason.trim() === ""} onClick={save}>{t("adminAi.save")}</button>
      {change.isSuccess && <p role="status" className="mt-3">{t("adminAi.saved")}</p>}
      {change.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(change.error)}</p>}
    </section>
  );
}
