"use client";

import { useActiveShop, useBillingCheckout, useBillingManage, useBillingOffers, useBillingState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { BillingManualSection } from "./billing-manual";

const METERS = {
  ai_message: "billing.meterAiMessage",
  voice_minute: "billing.meterVoiceMinute",
  image_analysis: "billing.meterImageAnalysis",
  template_message: "billing.meterTemplateMessage",
  sms: "billing.meterSms",
  assistant_run: "billing.meterAssistantRun",
} as const;

const STATUSES = {
  trialing: "billing.statusTrialing",
  active: "billing.statusActive",
  past_due: "billing.statusPastDue",
  grace: "billing.statusGrace",
  canceled: "billing.statusCanceled",
  expired: "billing.statusExpired",
  paused: "billing.statusPaused",
} as const;

/** Phase 231: the shop's plan and use. Read only. */
export function BillingPanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("billing.read") ? activeShop.id : null;
  const state = useBillingState(shopId);
  if (shopId === null) return null;
  if (state.isPending) return <p className="mt-6 text-sm">{t("billing.loading")}</p>;
  if (state.isError) return <p role="alert" className="mt-6 text-sm text-red-700">{errorMessage(state.error)}</p>;
  const { plan, status, ends_at, enforced, in_force, meters } = state.data;
  if (!plan) return <p className="mt-6 text-sm">{t("billing.noPlan")}</p>;
  return (
    <div className="mt-6 text-sm">
      <section className="rounded border border-slate-200 p-4">
        <p className="font-semibold">{t("billing.plan", { name: plan.code === "trial" ? t("billing.trial") : plan.name })}</p>
        {status && <p className="mt-1">{t(STATUSES[status])}</p>}
        {ends_at && <p className="mt-1">{t("billing.endsAt", { date: new Date(ends_at).toLocaleDateString(i18n.language) })}</p>}
      </section>
      {!enforced && <p className="mt-3 rounded bg-slate-100 p-3">{t("billing.notEnforced")}</p>}
      {enforced && !in_force && <p role="alert" className="mt-3 rounded bg-red-50 p-3 text-red-700">{t("billing.stopped")}</p>}
      <ul className="mt-4 space-y-3">
        {meters.map(({ meter, used, limit, near_limit, extra }) => (
          <li key={meter} className="rounded border border-slate-200 p-4">
            <p className="font-semibold">{t(METERS[meter])}</p>
            {extra > 0 && <p className="mt-1">{t("billing.extra", { extra })}</p>}
            <p className="mt-1">{limit === null ? t("billing.unlimited", { used }) : limit === 0 ? t("billing.notIncluded") : t("billing.used", { used, limit })}</p>
            {limit !== null && limit > 0 && (
              <>
                <progress className="mt-2 w-full" value={Math.min(used, limit)} max={limit} aria-label={t(METERS[meter])} />
                {(used >= limit || near_limit) && <p className="mt-1 text-amber-900">{used >= limit ? t("billing.full") : t("billing.near")}</p>}
              </>
            )}
          </li>
        ))}
      </ul>
      {activeShop?.permissions.includes("billing.manage") && <BillingBuy shopId={shopId} />}
      {activeShop?.permissions.includes("billing.manage") && <BillingManualSection shopId={shopId} />}
    </div>
  );
}

/** Phase 236: the owner buys or manages the subscription. The provider takes the money on its own page. */
function BillingBuy({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const offers = useBillingOffers(shopId);
  const checkout = useBillingCheckout();
  const manage = useBillingManage();
  if (offers.isError) return <p role="alert" className="mt-4 text-red-700">{errorMessage(offers.error)}</p>;
  if (!offers.data?.available) return null;
  const button = "mt-3 rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50";
  const error = checkout.error ?? manage.error;
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{t("billing.buyTitle")}</h2>
      {offers.data.has_subscription ? (
        <>
          <button type="button" className={button} disabled={manage.isPending} onClick={() => manage.mutate(shopId)}>{t("billing.manage")}</button>
          {manage.data?.update_payment_url && <a className="mt-3 block underline" href={manage.data.update_payment_url} target="_blank" rel="noreferrer">{t("billing.updateCard")}</a>}
          {manage.data?.cancel_url && <a className="mt-3 block underline" href={manage.data.cancel_url} target="_blank" rel="noreferrer">{t("billing.cancel")}</a>}
        </>
      ) : (
        <>
          <p className="mt-1">{t("billing.priceNote")}</p>
          {offers.data.offers.length === 0 && <p className="mt-3">{t("billing.noOffers")}</p>}
          {offers.data.offers.map((offer) => (
            <div key={offer.plan_code} className="mt-3 rounded border border-slate-200 p-4">
              <p className="font-semibold">{offer.name}</p>
              <ul className="mt-1">
                {(Object.keys(METERS) as (keyof typeof METERS)[]).map((meter) => (
                  <li key={meter}>{t(METERS[meter])}: {offer.limits[meter] === null ? t("billing.noLimit") : (offer.limits[meter] ?? t("billing.notIncluded"))}</li>
                ))}
              </ul>
              <button type="button" className={button} disabled={checkout.isPending || checkout.isSuccess} onClick={() => checkout.mutate({ shopId, planCode: offer.plan_code }, { onSuccess: ({ url }) => window.location.assign(url) })}>{t("billing.buy")}</button>
            </div>
          ))}
        </>
      )}
      {error && <p role="alert" className="mt-3 text-red-700">{errorMessage(error)}</p>}
    </section>
  );
}
