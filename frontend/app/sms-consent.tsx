"use client";

import { useSmsConsent } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

/** Phase 219: the shop records that the customer agreed to order SMS, or takes it back. */
export function SmsConsent({ shopId, customerId }: { shopId: string; customerId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { state, save } = useSmsConsent(shopId, customerId);
  if (state.isPending) return <p>{t("sms.loading")}</p>;
  if (state.isError) return <p role="alert" className="text-red-700">{errorMessage(state.error)}</p>;
  return (
    <div className="rounded border border-slate-200 p-3">
      <p>{state.data ? t("smsConsent.yes") : t("smsConsent.no")}</p>
      {!state.data && <p className="mt-1 text-slate-600">{t("smsConsent.ask")}</p>}
      {save.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(save.error)}</p>}
      <button type="button" disabled={save.isPending} onClick={() => save.mutate(!state.data)} className="mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50">
        {state.data ? t("smsConsent.remove") : t("smsConsent.record")}
      </button>
    </div>
  );
}
