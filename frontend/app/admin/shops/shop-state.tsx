"use client";

import { useAdminShopState, useSetAdminShopSuspended } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { button, field } from "../ai/shop-ai";

const STATUSES = { onboarding: "adminShop.onboarding", active: "adminShop.active", suspended: "adminShop.suspended", closed: "adminShop.closed" } as const;

/** Phase 250: our team suspends or enables one shop. */
export function ShopState({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useAdminShopState(shopId);
  const change = useSetAdminShopSuspended();
  const [reason, setReason] = useState("");
  if (state.isPending) return <p className="mt-3">{t("billing.loading")}</p>;
  if (state.isError) return <p role="alert" className="mt-3 text-red-700">{errorMessage(state.error)}</p>;
  const { status, suspension } = state.data;
  const suspended = status === "suspended";
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <p className="font-semibold">{t(STATUSES[status])}</p>
      {suspension && <p>{suspension.reason}</p>}
      {status !== "closed" && (
        <>
          {!suspended && <p>{t("adminShop.warning")}</p>}
          <label className="mt-2 block">{t("adminShop.reason")}
            <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className={button} disabled={change.isPending || reason.trim() === ""} onClick={() => change.mutate({ shop_id: shopId, suspended: !suspended, reason: reason.trim() }, { onSuccess: () => setReason("") })}>{suspended ? t("adminShop.enable") : t("adminShop.suspend")}</button>
        </>
      )}
      {change.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(change.error)}</p>}
    </div>
  );
}
