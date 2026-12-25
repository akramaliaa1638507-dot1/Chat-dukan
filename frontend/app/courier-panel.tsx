"use client";

import { courierJobActions, formatMoney, isLiveCourierJob, parseCashText } from "@chatdukan/shared";
import type { CourierAction, CourierJob, CourierSettings, DeliveryResponse, ShopMembership } from "@chatdukan/shared";
import { useCourierCommand, useCourierJobs, useCourierPolicy, useCourierSettings, useDispatchCourier, useSaveBookingAttempts, useSaveCourierSettings } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/** Courier bookings and settings (phase 175), inside the deliveries screen. Written, not run. */
export function CourierPanel({ shop, onBack }: { shop: ShopMembership; onBack: () => void }) {
  const list = useCourierJobs(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  return (
    <section className="mt-6 flex max-w-md flex-col gap-3 text-sm">
      <button type="button" onClick={onBack} className="self-start underline">{t("deliveries.back")}</button>
      <h2 className="text-lg font-semibold">{t("courier.title")}</h2>
      {list.isPending && <p>{t("deliveries.loading")}</p>}
      {list.isError && <p role="alert" className="text-red-700">{errorMessage(list.error)}</p>}
      {list.data && list.data.jobs.length === 0 && <p>{t("courier.empty")}</p>}
      {list.data?.jobs.map((j) => <JobCard key={j.id} shop={shop} job={j} />)}
      {shop.permissions.includes("integrations.manage") && <Settings shop={shop} />}
    </section>
  );
}

function JobCard({ shop, job }: { shop: ShopMembership; job: CourierJob }) {
  const [cashOpen, setCashOpen] = useState(false);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const command = useCourierCommand(shop.id);
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const press = (a: CourierAction) => (a === "cash" ? setCashOpen(true) : command.mutate({ jobId: job.id, action: a }));
  const sendCash = () => {
    const minor = parseCashText(text, job.currency);
    setBad(minor === null);
    if (minor !== null) command.mutate({ jobId: job.id, action: "cash", collectedMinor: minor }, { onSuccess: () => setCashOpen(false) });
  };
  return (
    <div className="flex flex-col gap-2 rounded border border-slate-300 p-3">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="font-medium">{t("deliveries.order")} {job.order_id.slice(0, 8)}</span>
        <span>{t(`courier.status.${job.status}`)}</span>
      </div>
      {job.cash_due && job.cod_amount_minor !== null && <p>{t("deliveries.cashDue")}: {formatMoney({ amount_minor: job.cod_amount_minor, currency: job.currency }, language)}</p>}
      {job.booking_ref && <p>{t("courier.booked")}: {job.booking_ref}</p>}
      {job.hold_reason && job.status === "held" && <p>{job.hold_reason}</p>}
      {job.booking_unknown && <p className="text-amber-800">{t("courier.unknown")}</p>}
      {job.courier_delivered && <p>{t("courier.delivered")}</p>}
      <div className="flex flex-wrap gap-2">
        {courierJobActions(job).map((a, i) => <button key={a} type="button" disabled={command.isPending} onClick={() => press(a)} className={i === 0 ? button : plainButton}>{t(`courier.action.${a}`)}</button>)}
      </div>
      {cashOpen && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">{t("deliveries.cashAmount")} ({job.currency})<input value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" dir="ltr" className={input} /></label>
          <button type="button" disabled={command.isPending} onClick={sendCash} className={button}>{t("deliveries.confirm")}</button>
        </div>
      )}
      {command.isSuccess && <p>{t("courier.sent")}</p>}
      {(bad || command.isError) && <p role="alert" className="text-red-700">{bad ? t("errors.bad_amount") : errorMessage(command.error)}</p>}
    </div>
  );
}

/** "Book courier" on one delivery. */
export function BookCourier({ shop, delivery }: { shop: ShopMembership; delivery: DeliveryResponse }) {
  const list = useCourierJobs(shop.id);
  const dispatch = useDispatchCourier(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  if (!list.data) return null;
  const job = list.data.jobs.find((j) => j.delivery_id === delivery.id && isLiveCourierJob(j.status));
  if (job) return <p>{t("courier.title")}: {t(`courier.status.${job.status}`)}</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-slate-600">{t("courier.feeNote")}</p>
      <button type="button" disabled={dispatch.isPending || dispatch.isSuccess} onClick={() => dispatch.mutate(delivery.id)} className={button}>{t("courier.book")}</button>
      {dispatch.isSuccess && <p>{t("courier.sent")}</p>}
      {dispatch.isError && <p role="alert" className="text-red-700">{errorMessage(dispatch.error)}</p>}
    </div>
  );
}

function Settings({ shop }: { shop: ShopMembership }) {
  const settings = useCourierSettings(shop.id);
  const policy = useCourierPolicy(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const error = settings.error ?? policy.error;
  return (
    <div className="flex flex-col gap-3 border-t border-slate-200 pt-3">
      <h3 className="font-semibold">{t("courier.settings")}</h3>
      {error && <p role="alert" className="text-red-700">{errorMessage(error)}</p>}
      {settings.data && !settings.data.couriers.some((c) => c.available) && <p>{t("courier.noCourier")}</p>}
      {settings.data?.couriers.filter((c) => c.available).map((c) => <CourierForm key={c.courier_key} shop={shop} courier={c} />)}
      {policy.data && <Attempts shop={shop} value={policy.data.max_booking_attempts} />}
    </div>
  );
}

const FIELDS = ["country", "city", "line", "contact_name", "contact_phone"] as const;
const LABELS = { country: "country", city: "city", line: "line", contact_name: "name", contact_phone: "phone" } as const;

function CourierForm({ shop, courier }: { shop: ShopMembership; courier: CourierSettings }) {
  const [enabled, setEnabled] = useState(courier.enabled);
  const [pickup, setPickup] = useState(() => Object.fromEntries(FIELDS.map((f) => [f, String(courier.pickup?.[f] ?? "")])) as Record<(typeof FIELDS)[number], string>);
  const save = useSaveCourierSettings(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const ready = FIELDS.every((f) => pickup[f].trim() !== "");
  const submit = () => save.mutate({ courierKey: courier.courier_key, body: { enabled, priority: courier.priority, pickup: { ...pickup, country: pickup.country.trim().toUpperCase() } } });
  return (
    <div className="flex flex-col gap-2 rounded border border-slate-300 p-3">
      <span className="font-medium">{courier.name}</span>
      <label className="flex gap-2"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{t("courier.enabled")}</label>
      {FIELDS.map((f) => <label key={f} className="flex flex-col gap-1">{t(`courier.${LABELS[f]}`)}<input value={pickup[f]} onChange={(e) => setPickup({ ...pickup, [f]: e.target.value })} className={input} /></label>)}
      <button type="button" disabled={!ready || save.isPending} onClick={submit} className={button}>{t("courier.save")}</button>
      {save.isSuccess && <p>{t("courier.saved")}</p>}
      {save.isError && <p role="alert" className="text-red-700">{errorMessage(save.error)}</p>}
    </div>
  );
}

function Attempts({ shop, value }: { shop: ShopMembership; value: number }) {
  const [text, setText] = useState(String(value));
  const save = useSaveBookingAttempts(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const n = Number(text);
  const invalid = !Number.isInteger(n) || n < 1 || n > 5;
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1">{t("courier.attempts")}<input value={text} onChange={(e) => setText(e.target.value)} inputMode="numeric" dir="ltr" className={input} /></label>
      <button type="button" disabled={invalid || save.isPending} onClick={() => save.mutate(n)} className={button}>{t("courier.save")}</button>
      {save.isSuccess && <p>{t("courier.saved")}</p>}
      {save.isError && <p role="alert" className="text-red-700">{errorMessage(save.error)}</p>}
    </div>
  );
}
