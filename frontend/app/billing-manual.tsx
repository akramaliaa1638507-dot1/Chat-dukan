"use client";

import type { BillingClaimRequest } from "@chatdukan/shared";
import { useBillingManual, useSubmitBillingClaim } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const METHODS = { easypaisa: "billing.methodEasypaisa", jazzcash: "billing.methodJazzcash", bank: "billing.methodBank" } as const;
const METER_NAMES = { ai_message: "billing.meterAiMessage", voice_minute: "billing.meterVoiceMinute", image_analysis: "billing.meterImageAnalysis", template_message: "billing.meterTemplateMessage", sms: "billing.meterSms", assistant_run: "billing.meterAssistantRun" } as const;
const STATUS = { pending: "billing.claimPending", approved: "billing.claimApproved", rejected: "billing.claimRejected" } as const;
const field = "mt-1 block w-full rounded border border-slate-300 p-2";

/** Phase 239: the owner sends our fee by EasyPaisa, JazzCash or bank and reports the transaction id. */
export function BillingManualSection({ shopId }: { shopId: string }) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const manual = useBillingManual(shopId);
  const submit = useSubmitBillingClaim();
  const [choice, setChoice] = useState("");
  const [method, setMethod] = useState<BillingClaimRequest["method"]>("easypaisa");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState<string | null>(null); // null: not typed, show the suggestion
  if (manual.isError) return <p role="alert" className="mt-4 text-red-700">{errorMessage(manual.error)}</p>;
  if (!manual.data) return null;
  const { instructions, plans, packs, claims } = manual.data;
  if (!instructions && claims.length === 0) return null;
  const waiting = claims.some((c) => c.status === "pending");
  const options = [...plans.map((p) => `plan:${p.plan_code}`), ...packs.map((p) => `pack:${p.pack_code}`)];
  const chosen = options.includes(choice) ? choice : (options[0] ?? "");
  const pack = packs.find((p) => `pack:${p.pack_code}` === chosen);
  const plan = plans.find((p) => `plan:${p.plan_code}` === chosen);
  // A pack has a fixed price. A plan shows the suggested amount; the owner may change it to what was really sent.
  const sent = pack ? String(pack.price_pkr) : (amount ?? String(plan?.price_pkr ?? ""));
  const ready = chosen !== "" && /^[A-Za-z0-9-]{4,60}$/.test(reference.trim()) && /^[1-9]\d{0,8}$/.test(sent);
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{t("billing.manualTitle")}</h2>
      {instructions && <p className="mt-2 whitespace-pre-line rounded bg-slate-100 p-3">{instructions}</p>}
      {waiting && <p className="mt-3">{t("billing.claimWaiting")}</p>}
      {instructions && !waiting && options.length > 0 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            submit.mutate({ shopId, body: { ...(pack ? { pack_code: pack.pack_code } : { plan_code: chosen.slice("plan:".length) }), method, reference: reference.trim(), amount_pkr: Number(sent) } }, { onSuccess: () => { setReference(""); setAmount(null); } });
          }}
        >
          <label className="mt-3 block">{t("billing.formPlan")}
            <select className={field} value={chosen} onChange={(e) => { setChoice(e.target.value); setAmount(null); }}>
              {plans.map((p) => <option key={p.plan_code} value={`plan:${p.plan_code}`}>{p.name}</option>)}
              {packs.map((p) => <option key={p.pack_code} value={`pack:${p.pack_code}`}>{t("billing.packOption", { units: p.units, meter: t(METER_NAMES[p.meter]), price: p.price_pkr })}</option>)}
            </select>
          </label>
          {plan?.price_usd != null && plan.price_pkr != null && <p className="mt-2 text-slate-600" dir="ltr">${plan.price_usd} = PKR {plan.price_pkr}</p>}
          <label className="mt-3 block">{t("billing.formMethod")}
            <select className={field} value={method} onChange={(e) => setMethod(e.target.value as BillingClaimRequest["method"])}>
              {(Object.keys(METHODS) as (keyof typeof METHODS)[]).map((m) => <option key={m} value={m}>{t(METHODS[m])}</option>)}
            </select>
          </label>
          <label className="mt-3 block">{t("billing.formReference")}
            <input className={field} dir="ltr" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <label className="mt-3 block">{t("billing.formAmount")}
            <input className={field} dir="ltr" inputMode="numeric" maxLength={9} readOnly={!!pack} value={sent} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} />
          </label>
          <button type="submit" className="mt-3 rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50" disabled={!ready || submit.isPending}>{t("billing.formSend")}</button>
          {submit.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(submit.error)}</p>}
        </form>
      )}
      <ul className="mt-4 space-y-2">
        {claims.map((c) => (
          <li key={c.id} className="rounded border border-slate-200 p-3">
            <p className="font-semibold">{t(STATUS[c.status])}</p>
            <p>{t(METHODS[c.method])} · <span dir="ltr">{c.reference}</span> · PKR {c.amount_pkr} · {new Date(c.submitted_at).toLocaleDateString(i18n.language)}</p>
            {c.note && <p className="mt-1">{c.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
