"use client";

import { AI_SWITCH_TARGETS } from "@chatdukan/shared";
import { useAdminAiSwitches, useChangeAdminAi } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { CompanyBudget } from "./company-budget";
import { button, field, ShopAi } from "./shop-ai";

const NAMES = { all_shops: "adminAi.all_shops", platform: "adminAi.platform", everything: "adminAi.everything" } as const;

/** Phase 247: our team stops AI for everyone, or for one shop. The database decides who may. */
export default function AdminAiPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminAiSwitches();
  const change = useChangeAdminAi();
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [shopId, setShopId] = useState("");
  const why = reason.trim();
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("adminAi.title")}</h1>
      {list.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {list.data && (
        <>
          <label className="mt-4 block">{t("adminAi.reason")}
            <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <ul className="mt-3 space-y-3">
            {AI_SWITCH_TARGETS.map((target) => {
              const row = list.data.switches.find((s) => s.target === target);
              const stopped = row?.state === "blocked";
              return (
                <li key={target} className="rounded border border-slate-200 p-4">
                  <p className="font-semibold">{t(NAMES[target])}: {stopped ? t("adminAi.stopped") : t("adminAi.running")}</p>
                  {stopped && <p>{row?.reason}</p>}
                  <button type="button" className={button} disabled={change.isPending || why === ""} onClick={() => change.mutate({ path: "switches", body: { target, blocked: !stopped, reason: why } })}>{stopped ? t("adminAi.start") : t("adminAi.stop")}</button>
                </li>
              );
            })}
          </ul>
          {change.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(change.error)}</p>}
          <CompanyBudget />
          <form className="mt-6" onSubmit={(e) => { e.preventDefault(); setShopId(text.trim()); }}>
            <label className="block">{t("adminAi.shopId")}
              <input className={field} dir="ltr" maxLength={36} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <button type="submit" className={button}>{t("adminAi.open")}</button>
          </form>
          {shopId !== "" && <ShopAi key={shopId} shopId={shopId} />}
        </>
      )}
    </div>
  );
}
