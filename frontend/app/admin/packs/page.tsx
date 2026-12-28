"use client";

import type { AdminPackSave } from "@chatdukan/shared";
import { useAdminPacks, useSaveAdminPack } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const METERS = { ai_message: "billing.meterAiMessage", voice_minute: "billing.meterVoiceMinute", image_analysis: "billing.meterImageAnalysis", template_message: "billing.meterTemplateMessage", sms: "billing.meterSms", assistant_run: "billing.meterAssistantRun" } as const;
const field = "mt-1 block w-full rounded border border-slate-300 p-2";

/** Phase 243: our team enters the top-up packs and their prices. The database decides who may. */
export default function AdminPacksPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useAdminPacks();
  const save = useSaveAdminPack();
  const [code, setCode] = useState("");
  const [meter, setMeter] = useState<AdminPackSave["meter"]>("ai_message");
  const [units, setUnits] = useState("");
  const [price, setPrice] = useState("");
  const [active, setActive] = useState(true);
  const [reason, setReason] = useState("");
  const ready = /^[a-z][a-z0-9_]{1,31}$/.test(code) && /^[1-9]\d{0,5}$/.test(units) && /^[1-9]\d{0,7}$/.test(price) && reason.trim() !== "";
  const digits = (v: string) => v.replace(/\D/g, "");
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("billing.packsTitle")}</h1>
      {list.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {list.data?.packs.length === 0 && <p className="mt-4">{t("billing.packEmpty")}</p>}
      <ul className="mt-4 space-y-2">
        {list.data?.packs.map((p) => (
          <li key={p.code}>
            <button type="button" className="min-h-11 w-full rounded border border-slate-200 p-3 text-start" onClick={() => { setCode(p.code); setMeter(p.meter); setUnits(String(p.units)); setPrice(String(p.price_pkr)); setActive(p.active); setReason(""); }}>
              <span dir="ltr">{p.code}</span>: {t("billing.packOption", { units: p.units, meter: t(METERS[p.meter]), price: p.price_pkr })}
              {!p.active && ` (${t("billing.packOff")})`}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save.mutate({ code, meter, units: Number(units), price_pkr: Number(price), active, reason: reason.trim() }, { onSuccess: () => setReason("") });
        }}
      >
        <label className="mt-3 block">{t("billing.packCode")}
          <input className={field} dir="ltr" maxLength={32} value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <label className="mt-3 block">{t("billing.packMeter")}
          <select className={field} value={meter} onChange={(e) => setMeter(e.target.value as AdminPackSave["meter"])}>
            {(Object.keys(METERS) as (keyof typeof METERS)[]).map((m) => <option key={m} value={m}>{t(METERS[m])}</option>)}
          </select>
        </label>
        <label className="mt-3 block">{t("billing.packUnits")}
          <input className={field} dir="ltr" inputMode="numeric" maxLength={6} value={units} onChange={(e) => setUnits(digits(e.target.value))} />
        </label>
        <label className="mt-3 block">{t("billing.packPrice")}
          <input className={field} dir="ltr" inputMode="numeric" maxLength={8} value={price} onChange={(e) => setPrice(digits(e.target.value))} />
        </label>
        <label className="mt-3 flex items-center gap-2">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("billing.packActive")}
        </label>
        <label className="mt-3 block">{t("billing.packReason")}
          <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="submit" className="mt-3 min-h-11 rounded bg-slate-900 px-4 text-white disabled:opacity-50" disabled={!ready || save.isPending}>{t("billing.packSave")}</button>
        {save.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(save.error)}</p>}
      </form>
    </div>
  );
}
