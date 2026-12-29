"use client";

import { useAdminHealth } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";

/** Phase 254: platform health checks. The worker also emails the owner (phase 255). */
export default function AdminHealthPage() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const health = useAdminHealth();
  // After a failed read the older figures are hidden: they must not look current.
  const data = health.isError ? undefined : health.data;
  const count = data?.checks.filter((c) => c.alert).length ?? 0;
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("adminHealth.title")}</h1>
      <button type="button" className="mt-3 min-h-11 rounded border border-slate-300 px-4" disabled={health.isFetching} onClick={() => void health.refetch()}>
        {t("adminHealth.refresh")}
      </button>
      {health.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {health.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(health.error)}</p>}
      {data && (
        <>
          <p className={`mt-4 font-semibold ${count > 0 ? "text-red-700" : ""}`}>{count > 0 ? t("adminHealth.alerts", { count }) : t("adminHealth.allGood")}</p>
          <p className="text-slate-600">{t("adminHealth.checkedAt", { time: new Date(data.checked_at).toLocaleString(i18n.language) })}</p>
          <ul className="mt-4 space-y-3">
            {data.checks.map((c) => (
              <li key={c.code} className={`rounded border p-3 ${c.alert ? "border-red-600" : "border-slate-200"}`}>
                <p className="font-semibold">{c.alert ? t("adminHealth.alert") : t("adminHealth.ok")}</p>
                <p>{t(`adminHealth.${c.code}`, { value: c.value, limit: c.limit })}</p>
                {c.code === "dead_jobs" && c.alert && <Link className="underline" href="/admin/jobs">{t("adminHealth.openJobs")}</Link>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
