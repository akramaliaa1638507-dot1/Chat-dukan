"use client";

import type { ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useAskLogisticsAdvice, useDeliveryExceptions, useLogisticsAdvice, useLogisticsAgent, useSetLogisticsAgent } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useState } from "react";

const button = "self-start rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-50";
const plain = "self-start rounded border border-slate-300 px-3 py-2 disabled:opacity-50";
type Row = { id: string; order_number: number; kind: string; detected_at: string };

export function DeliveryProblemsPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !activeShop.permissions.includes("delivery.assign")) return null;
  return <Problems key={activeShop.id} shop={activeShop} />;
}

function Problems({ shop }: { shop: ShopMembership }) {
  const t = useTranslation().t as unknown as (k: string) => string;
  const errorMessage = useErrorMessage();
  const manage = shop.permissions.includes("ai.manage");
  const agent = useLogisticsAgent(shop.id, manage);
  const toggle = useSetLogisticsAgent(shop.id);
  const list = useDeliveryExceptions(shop.id);
  const error = list.error ?? agent.error ?? toggle.error;
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      {manage && agent.data ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{t(`deliveryProblems.${agent.data.enabled ? "on" : "off"}`)}</span>
          <button type="button" className={plain} disabled={toggle.isPending} onClick={() => toggle.mutate(!agent.data.enabled)}>{t(`deliveryProblems.${agent.data.enabled ? "turnOff" : "turnOn"}`)}</button>
        </div>
      ) : null}
      {error ? <p role="alert">{errorMessage(error)}</p> : null}
      {list.data?.exceptions.length === 0 ? <p>{t("deliveryProblems.empty")}</p> : null}
      {list.data?.exceptions.map((x) => <Problem key={x.id} shopId={shop.id} row={x} />)}
    </section>
  );
}

function Problem({ shopId, row }: { shopId: string; row: Row }) {
  const t = useTranslation().t as unknown as (k: string) => string;
  const errorMessage = useErrorMessage();
  const ask = useAskLogisticsAdvice(shopId, row.id);
  // One key for this card, so a retry after a lost answer does not start a second run.
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const q = useLogisticsAdvice(shopId, row.id, ask.isSuccess ? requestKey : null);
  const advice = q.data?.advice;
  const old = advice ? Date.now() - Date.parse(advice.created_at) >= 24 * 3_600_000 : false;
  const message = advice && advice.ask_for.length > 0 ? `${t("deliveryProblems.message")} ${advice.ask_for.map((f) => t(`deliveryProblems.ask.${f}`)).join(", ")}` : null;
  const ended = ask.isSuccess && !q.isPlaceholderData && q.data?.run_ended === true;
  // The run is over and there is no fresh advice: it failed. A new key makes a new run possible.
  const failed = ended && (!advice || old);
  const again = () => { setRequestKey(crypto.randomUUID()); ask.reset(); };
  const error = q.error ?? ask.error;
  return (
    <article className="flex flex-col gap-2 rounded border border-slate-300 p-4">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="text-base font-semibold">{t(`deliveryProblems.kind.${row.kind}`)}</h2>
        <Link className="underline" href="/dashboard/deliveries">{t("deliveryProblems.order")} #{row.order_number} · {t("deliveryProblems.open")}</Link>
      </div>
      <p>{t("deliveryProblems.found")} {new Date(row.detected_at).toLocaleString()}</p>
      {advice ? (
        <div className="flex flex-col gap-2 rounded bg-slate-100 p-3">
          <strong>{t(`deliveryProblems.action.${advice.action}`)}</strong>
          {message ? <p>{message}</p> : null}
          {message ? <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(message)}>{t("deliveryProblems.copy")}</button> : null}
          <p>{t("deliveryProblems.advised")} {new Date(advice.created_at).toLocaleString()}. {t("deliveryProblems.check")}</p>
        </div>
      ) : null}
      {ask.isSuccess && !ended ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status">{t("deliveryProblems.asked")}</p>
          <button type="button" className={plain} onClick={() => void q.refetch()}>{t("deliveryProblems.refresh")}</button>
        </div>
      ) : !failed && q.isSuccess && (!advice || old) ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={ask.isPending} onClick={() => ask.mutate(requestKey)}>{t(`deliveryProblems.${advice ? "again" : "get"}`)}</button>
          <span>{t("deliveryProblems.cost")}</span>
        </div>
      ) : null}
      {failed ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">{t("deliveryProblems.failed")}</p>
          <button type="button" className={plain} onClick={again}>{t("deliveryProblems.again")}</button>
        </div>
      ) : null}
      {error ? <p role="alert">{errorMessage(error)}</p> : null}
    </article>
  );
}
