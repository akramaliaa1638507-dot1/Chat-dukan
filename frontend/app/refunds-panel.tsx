"use client";

import {
  REFUND_FILTERS,
  actionNeedsReason,
  checkReason,
  formatMoney,
  refundActions,
  refundFilterQuery,
} from "@chatdukan/shared";
import type { RefundAction, RefundFilter, RefundResponse, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop,
  useApproveRefund,
  useCompleteRefund,
  useFailRefund,
  useRefunds,
  useRejectRefund,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";

/**
 * Refunds (phase 128): the refund requests of the shop, in four groups. Seeing them needs payments.read; every button needs refunds.approve. The buttons come from the refund state
 * machine (`refundActions`), so a button exists only where a merchant may make that move; the server and the database check every move again, with the version of the card.
 * ChatDukan never moves money: "Money returned" only RECORDS that the merchant gave it back outside the system. Written, not run (brief item 449).
 * There is no order screen yet, so an order is shown by a short code.
 */
export function RefundsPanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("payments.read")
  )
    return null;
  return <Refunds shop={activeShop} />;
}

function Refunds({ shop }: { shop: ShopMembership }) {
  const [filter, setFilter] = useState<RefundFilter>("waiting");
  const [notice, setNotice] = useState<string | null>(null);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useRefunds(shop.id, { status: refundFilterQuery(filter), limit: 50 });
  const rows = list.data?.refunds ?? [];
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <p>{t("refunds.intro")}</p>
      <div className="flex flex-wrap items-center gap-2">
        {REFUND_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              setNotice(null);
            }}
            className={`${plainButton} ${filter === f ? "bg-slate-100 font-medium" : ""}`}
          >
            {t(`refunds.filter.${f}`)}
          </button>
        ))}
        <button type="button" onClick={() => void list.refetch()} className={plainButton}>
          {t("refunds.refresh")}
        </button>
      </div>
      {notice && (
        <p role="status" className="rounded bg-slate-100 p-2">
          {notice}
        </p>
      )}
      {list.isPending && <p>{t("refunds.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && rows.length === 0 && <p>{t(`refunds.empty.${filter}`)}</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.id}>
            <RefundCard shop={shop} refund={r} onDone={setNotice} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function RefundCard({
  shop,
  refund,
  onDone,
}: {
  shop: ShopMembership;
  refund: RefundResponse;
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const approve = useApproveRefund(shop.id);
  const reject = useRejectRefund(shop.id);
  const complete = useCompleteRefund(shop.id);
  const fail = useFailRefund(shop.id);
  const actions = refundActions(refund, shop.permissions);
  const busy = approve.isPending || reject.isPending || complete.isPending || fail.isPending;
  const failure = approve.error ?? reject.error ?? complete.error ?? fail.error;
  const needsReason = actions.some(actionNeedsReason);

  const run = (a: RefundAction) => {
    const done = { onSuccess: () => onDone(t(`refunds.did.${a}`)) };
    const v = refund.version;
    if (actionNeedsReason(a)) {
      const check = checkReason(reason);
      if (!check.ok) {
        setReasonError(t("refunds.reasonRequired"));
        return;
      }
      setReasonError(null);
      if (a === "reject")
        reject.mutate({ id: refund.id, expectedVersion: v, reason: check.reason }, done);
      else fail.mutate({ id: refund.id, expectedVersion: v, reason: check.reason }, done);
      return;
    }
    if (a === "approve") approve.mutate({ id: refund.id, expectedVersion: v }, done);
    else complete.mutate({ id: refund.id, expectedVersion: v }, done);
  };

  return (
    <div className="flex flex-col gap-2 rounded border border-slate-300 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {t("refunds.order")} {refund.order_id.slice(0, 8)}
        </span>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">
          {t(`refunds.status.${refund.status}`)}
        </span>
      </div>
      <p className="text-xl font-semibold">
        {formatMoney({ amount_minor: refund.amount_minor, currency: refund.currency }, language)}
      </p>
      {/* the reason texts are the ones of the refund advice screen: the same codes */}
      <p>
        {t("refunds.reason")}: {t(`recommendations.reasons.${refund.reason_code}`)}
      </p>
      <p className="text-xs text-slate-600">{t(`refunds.by.${refund.requested_by}`)}</p>
      {refund.status_reason && (
        <p>
          {t("refunds.givenReason")}: {refund.status_reason}
        </p>
      )}
      {refund.status === "approved" && (
        <p className="text-xs text-slate-600">
          {t(refund.mode === "manual" ? "refunds.noteManual" : "refunds.noteGateway")}
        </p>
      )}
      {actions.length === 0 &&
        (refund.status === "requested" || refund.status === "approved") &&
        !shop.permissions.includes("refunds.approve") && <p>{t("refunds.readOnly")}</p>}
      {actions.length > 0 && (
        <div className="flex flex-col gap-2">
          {needsReason && (
            <label className="flex flex-col gap-1">
              <span>{t("refunds.reasonLabel")}</span>
              <input
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonError(null);
                }}
                maxLength={500}
                className={input}
              />
            </label>
          )}
          {reasonError && (
            <p role="alert" className="text-red-700">
              {reasonError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((a) => (
              <button
                key={a}
                type="button"
                disabled={busy}
                onClick={() => run(a)}
                className={a === "approve" || a === "complete" ? button : plainButton}
              >
                {busy ? t("refunds.working") : t(`refunds.${a}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      {failure && (
        <p role="alert" className="text-red-700">
          {errorMessage(failure)}
        </p>
      )}
    </div>
  );
}
