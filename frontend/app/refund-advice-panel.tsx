"use client";

import {
  RECOMMENDATION_DISMISS_REASONS,
  canDecideRecommendation,
  checkConvertAmount,
  formatMoney,
  minorToText,
  newIdempotencyKey,
} from "@chatdukan/shared";
import type { RecommendationResponse, ShopMembership } from "@chatdukan/shared";
import {
  useActiveShop,
  useConvertRecommendation,
  useDismissRecommendation,
  useRecommendations,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const input = "rounded border border-slate-300 px-2 py-1";
const button = "self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50";
const plainButton = "self-start rounded border border-slate-300 px-3 py-1 disabled:opacity-50";
const FILTERS = ["open", "dismissed", "converted"] as const;
type Filter = (typeof FILTERS)[number];

/**
 * Refund advice (phase 126, old name 39A part 4c) of the merchant assistant. Seeing it needs payments.read; the two buttons need refunds.approve. A person can only say no
 * or ask for a refund REQUEST (which is approved elsewhere); the amount can only go down. The server checks everything again. Written, not run (brief item 447).
 * There is no order screen yet, so an order is shown by a short code.
 */
export function RefundAdvicePanel() {
  const { activeShop } = useActiveShop();
  if (
    !activeShop ||
    activeShop.status === "onboarding" ||
    !activeShop.permissions.includes("payments.read")
  )
    return null;
  return <Advice shop={activeShop} />;
}

function Advice({ shop }: { shop: ShopMembership }) {
  const [filter, setFilter] = useState<Filter>("open");
  const [notice, setNotice] = useState<string | null>(null);
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useRecommendations(shop.id, { status: filter, limit: 50 });
  const rows = list.data?.recommendations ?? [];
  const empty =
    filter === "open"
      ? "recommendations.empty"
      : filter === "dismissed"
        ? "recommendations.emptyDismissed"
        : "recommendations.emptyConverted";
  return (
    <section className="mt-6 flex flex-col gap-3 text-sm">
      <p>{t("recommendations.intro")}</p>
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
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
            {t(`recommendations.filter.${f}`)}
          </button>
        ))}
        <button type="button" onClick={() => void list.refetch()} className={plainButton}>
          {t("recommendations.refresh")}
        </button>
      </div>
      {notice && (
        <p role="status" className="rounded bg-slate-100 p-2">
          {notice}
        </p>
      )}
      {list.isPending && <p>{t("recommendations.loading")}</p>}
      {list.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(list.error)}
        </p>
      )}
      {list.data && rows.length === 0 && <p>{t(empty)}</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.id}>
            <AdviceCard shop={shop} rec={r} onDone={setNotice} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function AdviceCard({
  shop,
  rec,
  onDone,
}: {
  shop: ShopMembership;
  rec: RecommendationResponse;
  onDone: (message: string) => void;
}) {
  const [amountText, setAmountText] = useState(() =>
    minorToText(rec.suggested_amount_minor, rec.currency),
  );
  const [why, setWhy] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  // One key for this card: a repeated click or a retry after a lost answer can never make a second refund request.
  const [key] = useState(() => newIdempotencyKey());
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const convert = useConvertRecommendation(shop.id);
  const dismiss = useDismissRecommendation(shop.id);
  const decidable = canDecideRecommendation(rec, shop.permissions);
  const busy = convert.isPending || dismiss.isPending;
  const failure = convert.isError ? convert.error : dismiss.isError ? dismiss.error : null;
  const sameAmount =
    failure !== null && (failure as { code?: unknown }).code === "idempotency_conflict";

  const submitConvert = () => {
    const check = checkConvertAmount(amountText, rec);
    if (!check.ok) {
      setAmountError(
        t(
          check.code === "bad_amount"
            ? "recommendations.badAmount"
            : "recommendations.amountTooHigh",
        ),
      );
      return;
    }
    setAmountError(null);
    convert.mutate(
      {
        id: rec.id,
        body: {
          expected_version: rec.version,
          amount_minor: check.amountMinor,
          idempotency_key: key,
        },
      },
      { onSuccess: () => onDone(t("recommendations.madeRequest")) },
    );
  };
  const submitDismiss = () => {
    dismiss.mutate(
      { id: rec.id, body: { expected_version: rec.version, ...(why ? { reason_code: why } : {}) } },
      { onSuccess: () => onDone(t("recommendations.madeDismissed")) },
    );
  };

  return (
    <div className="flex flex-col gap-2 rounded border border-slate-300 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {t("recommendations.order")} {(rec.order_id ?? "").slice(0, 8)}
        </span>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">
          {t("recommendations.confidence")}:{" "}
          {t(`recommendations.confidenceLevel.${rec.confidence}`)}
        </span>
      </div>
      <p className="text-xl font-semibold">
        {formatMoney(
          { amount_minor: rec.suggested_amount_minor, currency: rec.currency },
          language,
        )}
      </p>
      <p>
        {t("recommendations.reason")}: {t(`recommendations.reasons.${rec.reason_code}`)}
      </p>
      <div className="rounded bg-slate-50 p-2">
        <p className="text-xs text-slate-600">{t("recommendations.says")}</p>
        <p>{rec.rationale}</p>
      </div>
      {rec.status !== "open" && (
        <p className="font-medium">{t(`recommendations.status.${rec.status}`)}</p>
      )}
      {rec.status === "open" && !decidable && <p>{t("recommendations.readOnly")}</p>}
      {decidable && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            <span>{t("recommendations.amount")}</span>
            <input
              value={amountText}
              onChange={(e) => {
                setAmountText(e.target.value);
                setAmountError(null);
              }}
              inputMode="decimal"
              dir="ltr"
              className={input}
            />
            <span className="text-xs text-slate-600">
              {t("recommendations.amountHint", {
                max: formatMoney(
                  { amount_minor: rec.max_refundable_minor, currency: rec.currency },
                  language,
                ),
              })}
            </span>
          </label>
          {amountError && (
            <p role="alert" className="text-red-700">
              {amountError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={submitConvert} className={button}>
              {convert.isPending ? t("recommendations.converting") : t("recommendations.convert")}
            </button>
            <select
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              aria-label={t("recommendations.why")}
              className={input}
            >
              <option value="">{t("recommendations.why")}</option>
              {RECOMMENDATION_DISMISS_REASONS.map((c) => (
                <option key={c} value={c}>
                  {t(`recommendations.dismissReasons.${c}`)}
                </option>
              ))}
            </select>
            <button type="button" disabled={busy} onClick={submitDismiss} className={plainButton}>
              {dismiss.isPending ? t("recommendations.dismissing") : t("recommendations.dismiss")}
            </button>
          </div>
          <p className="text-xs text-slate-600">{t("recommendations.note")}</p>
        </div>
      )}
      {failure && (
        <p role="alert" className="text-red-700">
          {sameAmount ? t("recommendations.sameAmount") : errorMessage(failure)}
        </p>
      )}
    </div>
  );
}
