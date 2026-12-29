"use client";

import { useViewShopForSupport } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { button, field } from "../ai/shop-ai";

/** Phase 252: read only, only while the owner allows it. The owner sees the reason. */
export function SupportView({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const view = useViewShopForSupport();
  const [reason, setReason] = useState("");
  const d = view.data;
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <h2 className="font-semibold">{t("adminSupport.title")}</h2>
      <label className="mt-2 block">{t("adminSupport.reason")}
        <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" className={button} disabled={view.isPending || reason.trim() === ""} onClick={() => view.mutate({ shop_id: shopId, reason: reason.trim() })}>{t("adminSupport.open")}</button>
      {view.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(view.error)}</p>}
      {d && (
        <ul className="mt-3 space-y-1">
          <li dir="ltr">{d.name} · {d.status} · {d.language} · {d.currency}</li>
          {d.channels.map((c, i) => <li key={i} dir="ltr">{c.provider}: {c.status}</li>)}
          <li>{t("adminSupport.orders")}: <span dir="ltr">{d.orders_30_days.map((o) => `${o.status} ${o.count}`).join(", ") || "0"}</span></li>
          <li>{t("adminSupport.deadJobs")}: {d.dead_jobs}</li>
          {d.ai_held && <li>{t("adminSupport.aiHeld")}</li>}
        </ul>
      )}
    </div>
  );
}
