"use client";

import { microToInput, type AdminAiUsage, type AdminAiUsageDays } from "@chatdukan/shared";
import { useAdminAiUsage } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const WINDOWS: readonly AdminAiUsageDays[] = ["1", "7", "30"];

/** Phase 258: AI calls, failures and estimated cost. No message text. */
export default function AdminAiUsagePage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [days, setDays] = useState<AdminAiUsageDays>("7");
  const usage = useAdminAiUsage(days);

  const row = (key: string, title: string, r: AdminAiUsage["shops"][number] | AdminAiUsage["agents"][number]) => (
    <li key={key} className="rounded border border-slate-200 p-3">
      <p className="font-semibold">{title}</p>
      <p>{t("adminUsage.calls", { count: r.calls })} · {t("adminUsage.failed", { count: r.failed })} · {t("adminUsage.refused", { count: r.refused })}</p>
      {"avg_ms" in r && <p>{t("adminUsage.time", { count: r.avg_ms })}</p>}
      {r.costs.length > 0 && <p>{t("adminUsage.cost", { value: r.costs.map((c) => `${microToInput(c.cost_micro)} ${c.currency}`).join(", ") })}</p>}
    </li>
  );

  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("adminUsage.title")}</h1>
      <div className="mt-3 flex gap-2">
        {WINDOWS.map((d) => (
          <button key={d} type="button" aria-pressed={days === d} className={`min-h-11 rounded border px-4 ${days === d ? "border-slate-900 font-semibold" : "border-slate-300"}`} onClick={() => setDays(d)}>
            {t(`adminUsage.days${d}`)}
          </button>
        ))}
      </div>
      {usage.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {usage.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(usage.error)}</p>}
      {usage.data && (
        <>
          {usage.data.agents.length === 0 && <p className="mt-4">{t("adminUsage.empty")}</p>}
          <p className="mt-4">{t("adminUsage.tools", { count: usage.data.refused_tool_calls })}</p>
          <h2 className="mt-4 text-lg font-semibold">{t("adminUsage.agents")}</h2>
          <ul className="mt-2 space-y-3">{usage.data.agents.map((a) => row(a.agent, a.agent, a))}</ul>
          <h2 className="mt-4 text-lg font-semibold">{t("adminUsage.shops")}</h2>
          <ul className="mt-2 space-y-3">{usage.data.shops.map((s) => row(s.shop_id, s.shop_name, s))}</ul>
        </>
      )}
    </div>
  );
}
