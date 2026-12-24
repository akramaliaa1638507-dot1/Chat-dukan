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
import { Text, TextInput, View } from "react-native";
import { Btn, Choice, ErrorText, inputClass } from "./ui";

const FILTERS = ["open", "dismissed", "converted"] as const;
type Filter = (typeof FILTERS)[number];

/**
 * Refund advice on the phone (phase 129), the same rules and shared helpers as the web screen (phase 126). Seeing it needs payments.read; the two buttons need refunds.approve.
 * A person can only say no or ask for a refund REQUEST (approved on the Refunds screen); the amount can only go down. The server checks everything again.
 * Written, not run, not tried on a device (brief item 450). There is no order screen yet, so an order is shown by a short code.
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
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("recommendations.title")}</Text>
      <Text className="text-sm text-slate-700">{t("recommendations.intro")}</Text>
      <Choice
        value={filter}
        onChange={(v) => {
          setFilter(v as Filter);
          setNotice(null);
        }}
        options={FILTERS.map((f) => ({ value: f, label: t(`recommendations.filter.${f}`) }))}
      />
      <Btn label={t("recommendations.refresh")} onPress={() => void list.refetch()} />
      {notice && (
        <Text accessibilityRole="alert" className="rounded bg-slate-100 p-2 text-sm text-slate-900">
          {notice}
        </Text>
      )}
      {list.isPending && (
        <Text className="text-sm text-slate-700">{t("recommendations.loading")}</Text>
      )}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && rows.length === 0 && <Text className="text-sm text-slate-700">{t(empty)}</Text>}
      {rows.map((r) => (
        <AdviceCard key={r.id} shop={shop} rec={r} onDone={setNotice} />
      ))}
    </View>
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
  // One key for this card: a repeated tap or a retry after a lost answer can never make a second refund request.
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
    <View className="gap-2 rounded border border-slate-300 p-3">
      <View className="flex-row flex-wrap justify-between gap-2">
        <Text className="font-medium text-slate-900">
          {t("recommendations.order")} {(rec.order_id ?? "").slice(0, 8)}
        </Text>
        <Text className="text-xs text-slate-700">
          {t("recommendations.confidence")}:{" "}
          {t(`recommendations.confidenceLevel.${rec.confidence}`)}
        </Text>
      </View>
      <Text className="text-xl font-semibold text-slate-900">
        {formatMoney(
          { amount_minor: rec.suggested_amount_minor, currency: rec.currency },
          language,
        )}
      </Text>
      <Text className="text-sm text-slate-900">
        {t("recommendations.reason")}: {t(`recommendations.reasons.${rec.reason_code}`)}
      </Text>
      <View className="rounded bg-slate-50 p-2">
        <Text className="text-xs text-slate-600">{t("recommendations.says")}</Text>
        <Text className="text-sm text-slate-900">{rec.rationale}</Text>
      </View>
      {rec.status !== "open" && (
        <Text className="text-sm font-medium text-slate-900">
          {t(`recommendations.status.${rec.status}`)}
        </Text>
      )}
      {rec.status === "open" && !decidable && (
        <Text className="text-sm text-slate-700">{t("recommendations.readOnly")}</Text>
      )}
      {decidable && (
        <View className="gap-2">
          <Text className="text-sm text-slate-700">{t("recommendations.amount")}</Text>
          <TextInput
            value={amountText}
            onChangeText={(v) => {
              setAmountText(v);
              setAmountError(null);
            }}
            keyboardType="decimal-pad"
            className={inputClass}
          />
          <Text className="text-xs text-slate-600">
            {t("recommendations.amountHint", {
              max: formatMoney(
                { amount_minor: rec.max_refundable_minor, currency: rec.currency },
                language,
              ),
            })}
          </Text>
          {amountError && <ErrorText>{amountError}</ErrorText>}
          <Btn
            primary
            busy={busy}
            label={
              convert.isPending ? t("recommendations.converting") : t("recommendations.convert")
            }
            onPress={submitConvert}
          />
          <Choice
            value={why}
            onChange={setWhy}
            options={[
              { value: "", label: t("recommendations.why") },
              ...RECOMMENDATION_DISMISS_REASONS.map((c) => ({
                value: c,
                label: t(`recommendations.dismissReasons.${c}`),
              })),
            ]}
          />
          <Btn
            busy={busy}
            label={
              dismiss.isPending ? t("recommendations.dismissing") : t("recommendations.dismiss")
            }
            onPress={submitDismiss}
          />
          <Text className="text-xs text-slate-600">{t("recommendations.note")}</Text>
        </View>
      )}
      {failure && (
        <ErrorText>
          {sameAmount ? t("recommendations.sameAmount") : errorMessage(failure)}
        </ErrorText>
      )}
    </View>
  );
}
