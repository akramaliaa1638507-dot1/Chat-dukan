"use client";

import type { AdminPlanList, AdminPlanSave } from "@chatdukan/shared";
import { useAdminPlans, useAdminPrices, useSaveAdminPlan, useSaveAdminPrice } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const METERS = { ai_message: "billing.meterAiMessage", voice_minute: "billing.meterVoiceMinute", image_analysis: "billing.meterImageAnalysis", template_message: "billing.meterTemplateMessage", sms: "billing.meterSms", assistant_run: "billing.meterAssistantRun" } as const;
type Meter = keyof typeof METERS;
type Limit = { value: string; unlimited: boolean };
const empty = (): Record<Meter, Limit> => Object.fromEntries(Object.keys(METERS).map((m) => [m, { value: "", unlimited: false }])) as Record<Meter, Limit>;
const field = "mt-1 block w-full rounded border border-slate-300 p-2";
const button = "mt-3 min-h-11 rounded bg-slate-900 px-4 text-white disabled:opacity-50";
const digits = (v: string) => v.replace(/\D/g, "");

/** Phase 245: our team makes the plans and connects provider prices. The database decides who may. */
export default function AdminPlansPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const plans = useAdminPlans();
  const save = useSaveAdminPlan();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [trialDays, setTrialDays] = useState("0");
  const [active, setActive] = useState(true);
  const [limits, setLimits] = useState(empty);
  const [reason, setReason] = useState("");

  const edit = (p: AdminPlanList["plans"][number]) => {
    setCode(p.code);
    setName(p.name);
    setTrialDays(String(p.trial_days));
    setActive(p.active);
    setReason("");
    const next = empty();
    for (const m of Object.keys(METERS) as Meter[]) {
      const v = p.limits[m];
      if (v === null) next[m] = { value: "", unlimited: true };
      else if (v !== undefined) next[m] = { value: String(v), unlimited: false };
    }
    setLimits(next);
  };
  const ready = /^[a-z][a-z0-9_]{1,31}$/.test(code) && name.trim() !== "" && trialDays !== "" && Number(trialDays) <= 90 && reason.trim() !== "";
  const send = () => {
    const out: AdminPlanSave["limits"] = {};
    for (const m of Object.keys(METERS) as Meter[]) {
      if (limits[m].unlimited) out[m] = null;
      else if (limits[m].value !== "") out[m] = Number(limits[m].value);
    }
    save.mutate({ code, name: name.trim(), limits: out, trial_days: Number(trialDays), active, reason: reason.trim() }, { onSuccess: () => setReason("") });
  };

  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("billing.plansTitle")}</h1>
      <p className="mt-2">{t("billing.planTrialNote")}</p>
      {plans.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {plans.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(plans.error)}</p>}
      <ul className="mt-4 space-y-2">
        {plans.data?.plans.map((p) => (
          <li key={p.code}>
            <button type="button" className="min-h-11 w-full rounded border border-slate-200 p-3 text-start" onClick={() => edit(p)}>
              <span dir="ltr">{p.code}</span>: {p.name}{!p.active && ` (${t("billing.packOff")})`}
            </button>
          </li>
        ))}
      </ul>
      <form className="mt-6" onSubmit={(e) => { e.preventDefault(); if (ready) send(); }}>
        <label className="mt-3 block">{t("billing.planCode")}
          <input className={field} dir="ltr" maxLength={32} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="mt-3 block">{t("billing.planName")}
          <input className={field} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="mt-3">{t("billing.planHelp")}</p>
        {(Object.keys(METERS) as Meter[]).map((m) => (
          <fieldset key={m} className="mt-3">
            <legend>{t(METERS[m])}</legend>
            <input aria-label={t(METERS[m])} className={field} dir="ltr" inputMode="numeric" maxLength={9} disabled={limits[m].unlimited} value={limits[m].value} onChange={(e) => setLimits({ ...limits, [m]: { value: digits(e.target.value), unlimited: false } })} />
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={limits[m].unlimited} onChange={(e) => setLimits({ ...limits, [m]: { value: "", unlimited: e.target.checked } })} />
              {t("billing.noLimit")}
            </label>
          </fieldset>
        ))}
        <label className="mt-3 block">{t("billing.planTrialDays")}
          <input className={field} dir="ltr" inputMode="numeric" maxLength={2} value={trialDays} onChange={(e) => setTrialDays(digits(e.target.value))} />
        </label>
        <label className="mt-3 flex items-center gap-2">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("billing.planActive")}
        </label>
        <label className="mt-3 block">{t("billing.packReason")}
          <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="submit" className={button} disabled={!ready || save.isPending}>{t("billing.packSave")}</button>
        {save.isSuccess && <p role="status" className="mt-3">{t("billing.shopSaved")}</p>}
        {save.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(save.error)}</p>}
      </form>
      <Prices plans={plans.data?.plans ?? []} />
    </div>
  );
}

function Prices({ plans }: { plans: AdminPlanList["plans"] }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminPrices();
  const save = useSaveAdminPrice();
  const [provider, setProvider] = useState("paddle");
  const [plan, setPlan] = useState("");
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const planCode = plan || plans[0]?.code || "";
  const ready = /^[a-z][a-z0-9_]{1,31}$/.test(provider) && planCode !== "" && reason.trim() !== "";
  return (
    <section className="mt-10">
      <h2 className="text-lg font-semibold">{t("billing.pricesTitle")}</h2>
      {list.isError && <p role="alert" className="mt-3 text-red-700">{errorMessage(list.error)}</p>}
      <ul className="mt-3 space-y-1">
        {list.data?.prices.map((p) => <li key={`${p.provider}:${p.plan_code}`} dir="ltr">{p.provider} · {p.plan_code} · {p.price_ref}</li>)}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save.mutate({ provider, plan_code: planCode, price_ref: ref.trim() || null, reason: reason.trim() }, { onSuccess: () => { setRef(""); setReason(""); } });
        }}
      >
        <label className="mt-3 block">{t("billing.priceProvider")}
          <input className={field} dir="ltr" maxLength={32} value={provider} onChange={(e) => setProvider(e.target.value)} />
        </label>
        <label className="mt-3 block">{t("billing.formPlan")}
          <select className={field} value={planCode} onChange={(e) => setPlan(e.target.value)}>
            {plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
        <label className="mt-3 block">{t("billing.priceRef")}
          <input className={field} dir="ltr" maxLength={200} value={ref} onChange={(e) => setRef(e.target.value)} />
        </label>
        <label className="mt-3 block">{t("billing.packReason")}
          <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="submit" className={button} disabled={!ready || save.isPending}>{t("billing.packSave")}</button>
        {save.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(save.error)}</p>}
      </form>
    </section>
  );
}
