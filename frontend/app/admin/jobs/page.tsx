"use client";

import type { AdminDeadJob } from "@chatdukan/shared";
import { useAdminDeadJobs, useRetryAdminDeadJob } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const field = "mt-1 block w-full rounded border border-slate-300 p-2";
const button = "mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50";

/** Phase 251: jobs that gave up. Retrying runs the job again, so it can send an old message. */
export default function AdminJobsPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminDeadJobs();
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("adminJobs.title")}</h1>
      <p className="mt-2 text-amber-800">{t("adminJobs.warning")}</p>
      {list.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {list.data?.jobs.length === 0 && <p className="mt-4">{t("adminJobs.empty")}</p>}
      <ul className="mt-4 space-y-3">
        {list.data?.jobs.map((job) => <Job key={`${job.source}-${job.id}`} job={job} />)}
      </ul>
    </div>
  );
}

function Job({ job }: { job: AdminDeadJob }) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const retry = useRetryAdminDeadJob();
  const [reason, setReason] = useState("");
  const stopped = job.shop_status === "suspended" || job.shop_status === "closed";
  return (
    <li className="rounded border border-slate-200 p-4">
      <p className="font-semibold">{job.shop_name}</p>
      <p dir="ltr">{job.kind} · {new Date(job.created_at).toLocaleString(i18n.language)}</p>
      <p>{t("adminJobs.attempts", { count: job.attempts })}</p>
      {job.last_error && <p dir="ltr" className="break-words text-slate-600">{job.last_error}</p>}
      {stopped ? <p>{t("adminJobs.stopped")}</p> : (
        <>
          <label className="mt-2 block">{t("adminJobs.reason")}
            <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className={button} disabled={retry.isPending || reason.trim() === ""} onClick={() => retry.mutate({ source: job.source, id: job.id, reason: reason.trim() })}>{t("adminJobs.retry")}</button>
        </>
      )}
      {retry.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(retry.error)}</p>}
    </li>
  );
}
