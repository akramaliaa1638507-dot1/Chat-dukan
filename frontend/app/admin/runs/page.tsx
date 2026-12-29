"use client";

import { microToInput } from "@chatdukan/shared";
import { useAdminAiRuns } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

/** Phase 253: the newest AI runs. No message text. */
export default function AdminRunsPage() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const [failedOnly, setFailedOnly] = useState(false);
  const list = useAdminAiRuns(failedOnly);
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("adminRuns.title")}</h1>
      <label className="mt-3 flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} />
        {t("adminRuns.failedOnly")}
      </label>
      {list.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {list.data?.runs.length === 0 && <p className="mt-4">{t("adminRuns.empty")}</p>}
      <ul className="mt-4 space-y-3">
        {list.data?.runs.map((r) => (
          <li key={r.id} className="rounded border border-slate-200 p-3">
            <p className="font-semibold">{r.shop_name ?? t("adminRuns.company")}</p>
            <p dir="ltr">{r.agent} · {r.status}{r.reason ? ` · ${r.reason}` : ""}</p>
            <p dir="ltr" className="text-slate-600">{new Date(r.started_at).toLocaleString(i18n.language)} · {microToInput(r.cost_micro)} {r.currency}{r.steps === null ? "" : ` · ${t("adminRuns.steps", { count: r.steps })}`}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
