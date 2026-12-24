"use client";

import {
  DELIVERY_FAILURE_REASONS,
  DELIVERY_METHODS,
  DELIVERY_STATUSES,
  cashGap,
  deliveryActions,
  formatMoney,
  newIdempotencyKey,
  parseCashText,
} from "@chatdukan/shared";
import type {
  DeliveryAction,
  DeliveryMethod,
  DeliveryResponse,
  ShopMembership,
} from "@chatdukan/shared";
import {
  useActiveShop,
  useAssignDelivery,
  useAuth,
  useCancelDelivery,
  useDeliveries,
  useDelivery,
  useDeliveryHistory,
  useFailDelivery,
  useOpenDelivery,
  useRecordDeliveryCash,
  useStepDelivery,
} from "@chatdukan/shared/hooks";
import type { DeliveryStep } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const STEP: Partial<Record<DeliveryAction, DeliveryStep>> = {
  pickUp: "pick-up",
  startTransit: "start-transit",
  deliver: "deliver",
  returnBack: "return",
  settle: "settle",
};
const FORMS: readonly DeliveryAction[] = ["assign", "fail", "cancel", "recordCash"];

/**
 * Deliveries (phase 120, old name 39 part 4) for the merchant (delivery.assign) and for the rider (delivery.update). One screen: a rider sees only his own
 * deliveries (the server and row security decide), a merchant all of them. The buttons come from the rules of the server (`deliveryActions`), so a button is
 * never offered for a move the server would refuse; the server still checks every move. Written, not run (brief item 441).
 * There is no list of riders or of orders yet (the team and orders screens are not built): the merchant pastes an id.
 */
export function DeliveriesPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding") return null;
  const isMerchant = activeShop.permissions.includes("delivery.assign");
  if (!isMerchant && !activeShop.permissions.includes("delivery.read")) return null;
  return <Deliveries shop={activeShop} isMerchant={isMerchant} />;
}

function Deliveries({ shop, isMerchant }: { shop: ShopMembership; isMerchant: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [status, setStatus] = useState("");
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const list = useDeliveries(shop.id, { limit: 50, ...(status ? { status } : {}) });

  if (openId)
    return (
      <DeliveryDetail
        shop={shop}
        id={openId}
        isMerchant={isMerchant}
        onBack={() => setOpenId(null)}
      />
    );
  if (opening)
    return (
      <OpenDeliveryForm
        shop={shop}
        onDone={(id) => {
          setOpening(false);
          setOpenId(id);
        }}
        onBack={() => setOpening(false)}
      />
    );

  const rows = list.data?.deliveries ?? [];
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{t("deliveries.title")}</h2>
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label={t("deliveries.title")}
          className={input}
        >
          <option value="">{t("deliveries.all")}</option>
          {DELIVERY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`deliveries.status.${s}`)}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void list.refetch()} className={plainButton}>
          {t("deliveries.refresh")}
        </button>
        {isMerchant && (
          <button type="button" onClick={() => setOpening(true)} className={button}>
            {t("deliveries.openTitle")}
          </button>
        )}
      </div>
      {list.isPending && <p>{t("deliveries.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && rows.length === 0 && (
        <p>{isMerchant ? t("deliveries.empty") : t("deliveries.emptyRider")}</p>
      )}
      <ul className="flex flex-col gap-2">
        {rows.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => setOpenId(d.id)}
              className="flex w-full flex-col gap-1 rounded border border-slate-300 p-3 text-start"
            >
              <span className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">
                  {t("deliveries.order")} {d.order_id.slice(0, 8)}
                </span>
                <span>{t(`deliveries.status.${d.status}`)}</span>
              </span>
              {d.cod_amount_minor !== null && (
                <span>
                  {t("deliveries.cashDue")}:{" "}
                  {formatMoney(
                    { amount_minor: d.cod_amount_minor, currency: d.currency },
                    language,
                  )}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenDeliveryForm({
  shop,
  onDone,
  onBack,
}: {
  shop: ShopMembership;
  onDone: (id: string) => void;
  onBack: () => void;
}) {
  const [orderId, setOrderId] = useState("");
  const [method, setMethod] = useState<DeliveryMethod>("own_rider");
  const [courierKey, setCourierKey] = useState("");
  // One key for this form: pressing the button twice, or trying again after a lost answer, never opens two deliveries.
  const [key] = useState(() => newIdempotencyKey());
  const open = useOpenDelivery(shop.id);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const submit = () =>
    open.mutate(
      {
        order_id: orderId.trim(),
        method,
        ...(method === "courier" ? { courier_key: courierKey.trim() } : {}),
        idempotency_key: key,
      },
      { onSuccess: (r) => onDone(r.delivery.id) },
    );
  return (
    <section className="mt-6 flex max-w-md flex-col gap-3 text-sm">
      <button type="button" onClick={onBack} className="self-start underline">
        {t("deliveries.back")}
      </button>
      <h2 className="text-lg font-semibold">{t("deliveries.openTitle")}</h2>
      <label className="flex flex-col gap-1">
        {t("deliveries.orderId")}
        <input
          value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          className={input}
          dir="ltr"
        />
      </label>
      <p className="text-slate-600">{t("deliveries.orderIdHint")}</p>
      <label className="flex flex-col gap-1">
        {t("deliveries.method")}
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value as DeliveryMethod)}
          className={input}
        >
          {DELIVERY_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`deliveries.methodName.${m}`)}
            </option>
          ))}
        </select>
      </label>
      {method === "courier" && (
        <label className="flex flex-col gap-1">
          {t("deliveries.courierKey")}
          <input
            value={courierKey}
            onChange={(e) => setCourierKey(e.target.value)}
            className={input}
            dir="ltr"
          />
        </label>
      )}
      {open.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(open.error)}
        </p>
      )}
      <button
        type="button"
        disabled={open.isPending || orderId.trim() === ""}
        onClick={submit}
        className={button}
      >
        {t("deliveries.openNow")}
      </button>
    </section>
  );
}

function DeliveryDetail({
  shop,
  id,
  isMerchant,
  onBack,
}: {
  shop: ShopMembership;
  id: string;
  isMerchant: boolean;
  onBack: () => void;
}) {
  const { user } = useAuth();
  const one = useDelivery(shop.id, id);
  const history = useDeliveryHistory(shop.id, id, isMerchant);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const back = (
    <button type="button" onClick={onBack} className="self-start underline">
      {t("deliveries.back")}
    </button>
  );
  if (one.isPending)
    return (
      <section className="mt-6 flex flex-col gap-3 text-sm">
        {back}
        <p>{t("deliveries.loading")}</p>
      </section>
    );
  if (one.isError)
    return (
      <section className="mt-6 flex flex-col gap-3 text-sm">
        {back}
        <p role="alert" className="text-red-700">
          {errorMessage(one.error)}
        </p>
      </section>
    );
  return (
    <section className="mt-6 flex max-w-md flex-col gap-3 text-sm">
      {back}
      <DeliveryCard shop={shop} d={one.data} isMerchant={isMerchant} userId={user?.id ?? ""} />
      {isMerchant && (
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold">{t("deliveries.history")}</h3>
          {history.data && history.data.events.length === 0 && (
            <p>{t("deliveries.historyEmpty")}</p>
          )}
          <ul className="flex flex-col gap-1">
            {history.data?.events.map((e, i) => (
              <li key={i}>
                {e.from_status ? t(`deliveries.status.${e.from_status}`) : "-"} →{" "}
                {t(`deliveries.status.${e.to_status}`)} · {t(`deliveries.by.${e.actor_type}`)} ·{" "}
                {new Date(e.created_at).toLocaleString()}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function DeliveryCard({
  shop,
  d,
  isMerchant,
  userId,
}: {
  shop: ShopMembership;
  d: DeliveryResponse;
  isMerchant: boolean;
  userId: string;
}) {
  const [form, setForm] = useState<DeliveryAction | null>(null);
  const [text, setText] = useState("");
  const [reason, setReason] =
    useState<(typeof DELIVERY_FAILURE_REASONS)[number]>("customer_not_home");
  const [localError, setLocalError] = useState<string | null>(null);
  const step = useStepDelivery(shop.id);
  const assign = useAssignDelivery(shop.id);
  const fail = useFailDelivery(shop.id);
  const cancel = useCancelDelivery(shop.id);
  const cash = useRecordDeliveryCash(shop.id);
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();

  const actions = deliveryActions(d, { isMerchant, userId });
  const gap = cashGap(d);
  const money = (n: number) => formatMoney({ amount_minor: n, currency: d.currency }, language);
  const mutations = [step, assign, fail, cancel, cash];
  const busy = mutations.some((m) => m.isPending);
  const failed = mutations.find((m) => m.isError);
  const done = () => {
    setForm(null);
    setText("");
    setLocalError(null);
  };
  const v = d.version;

  const press = (a: DeliveryAction) => {
    setLocalError(null);
    for (const m of mutations) m.reset();
    const s = STEP[a];
    if (s) step.mutate({ id: d.id, step: s, body: { expected_version: v } }, { onSuccess: done });
    else setForm(a);
  };
  const submit = () => {
    if (form === "assign")
      assign.mutate(
        { id: d.id, body: { expected_version: v, assignee_user_id: text.trim() } },
        { onSuccess: done },
      );
    else if (form === "fail")
      fail.mutate(
        { id: d.id, body: { expected_version: v, reason_code: reason } },
        { onSuccess: done },
      );
    else if (form === "cancel")
      cancel.mutate(
        { id: d.id, body: { expected_version: v, reason: text.trim() } },
        { onSuccess: done },
      );
    else if (form === "recordCash") {
      const minor = parseCashText(text, d.currency);
      if (minor === null) return setLocalError(t("errors.bad_amount"));
      cash.mutate(
        { id: d.id, body: { expected_version: v, collected_minor: minor } },
        { onSuccess: done },
      );
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded border border-slate-300 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {t("deliveries.order")} {d.order_id.slice(0, 8)}
        </span>
        <span>{t(`deliveries.status.${d.status}`)}</span>
      </div>
      <dl className="grid grid-cols-2 gap-1">
        <dt>{t("deliveries.method")}</dt>
        <dd>{t(`deliveries.methodName.${d.method}`)}</dd>
        {d.assignee_user_id && (
          <>
            <dt>{t("deliveries.rider")}</dt>
            <dd dir="ltr">{d.assignee_user_id.slice(0, 8)}</dd>
          </>
        )}
        {d.cod_amount_minor !== null && (
          <>
            <dt>{t("deliveries.cashDue")}</dt>
            <dd>{money(d.cod_amount_minor)}</dd>
          </>
        )}
        {d.cod_collected_minor !== null && (
          <>
            <dt>{t("deliveries.cashCollected")}</dt>
            <dd>{money(d.cod_collected_minor)}</dd>
          </>
        )}
        <dt>{t("deliveries.attempts")}</dt>
        <dd>{d.attempts}</dd>
        {d.failure_reason_code && (
          <>
            <dt>{t("deliveries.failureReason")}</dt>
            <dd>{t(`deliveries.reasons.${d.failure_reason_code}`)}</dd>
          </>
        )}
        {d.status_reason && (
          <>
            <dt>{t("deliveries.cancelReason")}</dt>
            <dd>{d.status_reason}</dd>
          </>
        )}
      </dl>
      {gap && gap.shortMinor > 0 && (
        <p role="status" className="text-amber-800">
          {t("deliveries.cashShort", { amount: money(gap.shortMinor) })}
        </p>
      )}
      {gap && gap.overMinor > 0 && (
        <p role="status">{t("deliveries.cashOver", { amount: money(gap.overMinor) })}</p>
      )}

      {form === null && actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              disabled={busy}
              onClick={() => press(a)}
              className={a === actions[0] ? button : plainButton}
            >
              {t(`deliveries.action.${a}`)}
            </button>
          ))}
        </div>
      )}
      {form !== null && FORMS.includes(form) && (
        <div className="flex flex-col gap-2">
          <h3 className="font-semibold">{t(`deliveries.action.${form}`)}</h3>
          {form === "assign" && (
            <>
              <label className="flex flex-col gap-1">
                {t("deliveries.riderId")}
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  className={input}
                  dir="ltr"
                />
              </label>
              <p className="text-slate-600">{t("deliveries.riderIdHint")}</p>
            </>
          )}
          {form === "fail" && (
            <label className="flex flex-col gap-1">
              {t("deliveries.failureReason")}
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as typeof reason)}
                className={input}
              >
                {DELIVERY_FAILURE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`deliveries.reasons.${r}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {form === "cancel" && (
            <label className="flex flex-col gap-1">
              {t("deliveries.cancelReason")}
              <input value={text} onChange={(e) => setText(e.target.value)} className={input} />
            </label>
          )}
          {form === "recordCash" && (
            <label className="flex flex-col gap-1">
              {t("deliveries.cashAmount")} ({d.currency})
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                inputMode="decimal"
                className={input}
                dir="ltr"
              />
            </label>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || (form !== "fail" && form !== "recordCash" && text.trim() === "")}
              onClick={submit}
              className={button}
            >
              {t("deliveries.confirm")}
            </button>
            <button type="button" disabled={busy} onClick={done} className={plainButton}>
              {t("deliveries.close")}
            </button>
          </div>
        </div>
      )}
      {(localError || failed) && (
        <p role="alert" className="text-red-700">
          {localError ?? errorMessage(failed?.error)}
        </p>
      )}
    </div>
  );
}
