"use client";

import type { AdminShopPlanList, AdminSubscriptionRequest } from "@chatdukan/shared";
import { useAdminPlans, useAdminShopPlans, useAdminShopUsage, useChangeAdminShop } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { ShopAi } from "../ai/shop-ai";
import { ShopState } from "./shop-state";
import { SupportView } from "./support-view";

const METERS = { ai_message: "billing.meterAiMessage", voice_minute: "billing.meterVoiceMinute", image_analysis: "billing.meterImageAnalysis", template_message: "billing.meterTemplateMessage", sms: "billing.meterSms", assistant_run: "billing.meterAssistantRun" } as const;
const STATUSES = { trialing: "billing.statusTrialing", active: "billing.statusActive", past_due: "billing.statusPastDue", grace: "billing.statusGrace", canceled: "billing.statusCanceled", expired: "billing.statusExpired", paused: "billing.statusPaused" } as const;
type Meter = keyof typeof METERS;
type Status = AdminSubscriptionRequest["status"];
const field = "mt-1 block w-full rounded border border-slate-300 p-2";
const button = "mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50";

/** Phase 244: our team sees every shop's plan and changes it. The database decides who may. */
export default function AdminShopsPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const list = useAdminShopPlans(search);
  return (
    <div className="text-sm">
      <h1 className="text-2xl font-semibold">{t("billing.shopsTitle")}</h1>
      <form className="mt-4" onSubmit={(e) => { e.preventDefault(); setSearch(text.trim()); }}>
        <label className="block">{t("billing.shopSearch")}
          <input className={field} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" className={button}>{t("billing.shopFind")}</button>
      </form>
      {list.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {list.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(list.error)}</p>}
      {list.data?.shops.length === 0 && <p className="mt-4">{t("billing.shopEmpty")}</p>}
      <ul className="mt-4 space-y-3">
        {list.data?.shops.map((s) => <Shop key={s.shop_id} shop={s} />)}
      </ul>
    </div>
  );
}

function Shop({ shop }: { shop: AdminShopPlanList["shops"][number] }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded border border-slate-200 p-4">
      <p className="font-semibold">{shop.shop_name}</p>
      <p dir="ltr" className="text-slate-600">{shop.shop_id}</p>
      <p className="mt-1">
        {shop.plan_code === null ? t("billing.shopNoPlan") : t("billing.plan", { name: shop.plan_code })}
        {shop.status && ` · ${t(STATUSES[shop.status])}`}
        {shop.current_period_end && ` · ${t("billing.endsAt", { date: new Date(shop.current_period_end).toLocaleDateString(i18n.language) })}`}
      </p>
      {Object.entries(shop.overrides).map(([m, v]) => <p key={m}>{t(METERS[m as Meter])}: {v ?? t("billing.noLimit")}</p>)}
      <button type="button" className={button} aria-expanded={open} onClick={() => setOpen(!open)}>{t("billing.shopManage")}</button>
      {open && <ShopState shopId={shop.shop_id} />}
      {open && <SupportView shopId={shop.shop_id} />}
      {open && <Usage shopId={shop.shop_id} />}
      {open && <Change shopId={shop.shop_id} />}
      {open && <ShopAi shopId={shop.shop_id} />}
    </li>
  );
}

function Usage({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const usage = useAdminShopUsage(shopId);
  if (usage.isPending) return <p className="mt-3">{t("billing.loading")}</p>;
  if (usage.isError) return <p role="alert" className="mt-3 text-red-700">{errorMessage(usage.error)}</p>;
  return (
    <ul className="mt-3 border-t border-slate-200 pt-3">
      {usage.data.meters.map(({ meter, used, limit, extra }) => (
        <li key={meter}>
          {t(METERS[meter])}: {limit === null ? t("billing.unlimited", { used }) : t("billing.used", { used, limit })}
          {extra > 0 && ` · ${t("billing.extra", { extra })}`}
        </li>
      ))}
    </ul>
  );
}

function Change({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const plans = useAdminPlans();
  const change = useChangeAdminShop();
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [days, setDays] = useState("30");
  const [meter, setMeter] = useState<Meter>("ai_message");
  const [max, setMax] = useState("");
  const [units, setUnits] = useState("");
  const active = plans.data?.plans.filter((p) => p.active) ?? [];
  const planCode = plan || active[0]?.code || "";
  const why = reason.trim();
  const blocked = change.isPending || why === "";
  const base = { shop_id: shopId, reason: why };
  const givePlan = () => {
    const now = Date.now();
    change.mutate({ path: "subscription", body: { ...base, plan_code: planCode, status, current_period_start: new Date(now).toISOString(), current_period_end: new Date(now + Number(days) * 86_400_000).toISOString(), grace_until: null } });
  };
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <label className="block">{t("billing.packReason")}
        <input className={field} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>

      <h2 className="mt-4 font-semibold">{t("billing.shopSetPlan")}</h2>
      <p>{t("billing.shopReplace")}</p>
      <label className="mt-2 block">{t("billing.formPlan")}
        <select className={field} value={planCode} onChange={(e) => setPlan(e.target.value)}>
          {active.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
        </select>
      </label>
      <label className="mt-2 block">{t("billing.shopStatus")}
        <select className={field} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          {(["active", "trialing", "paused", "canceled", "expired"] as const).map((v) => <option key={v} value={v}>{t(STATUSES[v])}</option>)}
        </select>
      </label>
      <label className="mt-2 block">{t("billing.shopDays")}
        <input className={field} dir="ltr" inputMode="numeric" maxLength={3} value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
      </label>
      <button type="button" className={button} disabled={blocked || planCode === "" || !(Number(days) > 0)} onClick={givePlan}>{t("billing.shopGive")}</button>

      <h2 className="mt-4 font-semibold">{t("billing.shopLimit")}</h2>
      <label className="mt-2 block">{t("billing.packMeter")}
        <select className={field} value={meter} onChange={(e) => setMeter(e.target.value as Meter)}>
          {(Object.keys(METERS) as Meter[]).map((m) => <option key={m} value={m}>{t(METERS[m])}</option>)}
        </select>
      </label>
      <label className="mt-2 block">{t("billing.shopMax")}
        <input className={field} dir="ltr" inputMode="numeric" maxLength={9} value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} />
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={button} disabled={blocked} onClick={() => change.mutate({ path: "override", body: { ...base, action: "set", meter, max: max === "" ? null : Number(max) } })}>{t("billing.shopSetLimit")}</button>
        <button type="button" className={button} disabled={blocked} onClick={() => change.mutate({ path: "override", body: { ...base, action: "clear", meter } })}>{t("billing.shopClearLimit")}</button>
      </div>

      <h2 className="mt-4 font-semibold">{t("billing.shopAddUnits")}</h2>
      <input aria-label={t("billing.shopAddUnits")} className={field} dir="ltr" maxLength={8} value={units} onChange={(e) => setUnits(e.target.value.replace(/[^\d-]/g, ""))} />
      <button type="button" className={button} disabled={blocked || !/^-?[1-9]\d{0,5}$/.test(units)} onClick={() => change.mutate({ path: "topups", body: { ...base, meter, units: Number(units) } }, { onSuccess: () => setUnits("") })}>{t("billing.shopAdd")}</button>

      {change.isSuccess && <p role="status" className="mt-3">{t("billing.shopSaved")}</p>}
      {change.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(change.error)}</p>}
    </div>
  );
}
