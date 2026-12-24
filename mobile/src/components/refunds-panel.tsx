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
import { Text, TextInput, View } from "react-native";
import { Btn, Choice, ErrorText, inputClass } from "./ui";

/**
 * Refunds on the phone (phase 129), the same rules and shared helpers as the web screen (phase 128). Seeing refunds needs payments.read; every button needs refunds.approve. The buttons come
 * from the refund state machine (`refundActions`); the server and the database check every move again, with the version of the card. ChatDukan never moves money: "Money returned" only
 * RECORDS that the merchant gave it back outside the system. Written, not run, not tried on a device (brief item 450). An order is shown by a short code (no order screen yet).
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
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("refunds.title")}</Text>
      <Text className="text-sm text-slate-700">{t("refunds.intro")}</Text>
      <Choice
        value={filter}
        onChange={(v) => {
          setFilter(v as RefundFilter);
          setNotice(null);
        }}
        options={REFUND_FILTERS.map((f) => ({ value: f, label: t(`refunds.filter.${f}`) }))}
      />
      <Btn label={t("refunds.refresh")} onPress={() => void list.refetch()} />
      {notice && (
        <Text accessibilityRole="alert" className="rounded bg-slate-100 p-2 text-sm text-slate-900">
          {notice}
        </Text>
      )}
      {list.isPending && <Text className="text-sm text-slate-700">{t("refunds.loading")}</Text>}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && rows.length === 0 && (
        <Text className="text-sm text-slate-700">{t(`refunds.empty.${filter}`)}</Text>
      )}
      {rows.map((r) => (
        <RefundCard key={r.id} shop={shop} refund={r} onDone={setNotice} />
      ))}
    </View>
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
    <View className="gap-2 rounded border border-slate-300 p-3">
      <View className="flex-row flex-wrap justify-between gap-2">
        <Text className="font-medium text-slate-900">
          {t("refunds.order")} {refund.order_id.slice(0, 8)}
        </Text>
        <Text className="text-xs text-slate-700">{t(`refunds.status.${refund.status}`)}</Text>
      </View>
      <Text className="text-xl font-semibold text-slate-900">
        {formatMoney({ amount_minor: refund.amount_minor, currency: refund.currency }, language)}
      </Text>
      {/* the reason texts are the ones of the refund advice screen: the same codes */}
      <Text className="text-sm text-slate-900">
        {t("refunds.reason")}: {t(`recommendations.reasons.${refund.reason_code}`)}
      </Text>
      <Text className="text-xs text-slate-600">{t(`refunds.by.${refund.requested_by}`)}</Text>
      {refund.status_reason && (
        <Text className="text-sm text-slate-900">
          {t("refunds.givenReason")}: {refund.status_reason}
        </Text>
      )}
      {refund.status === "approved" && (
        <Text className="text-xs text-slate-600">
          {t(refund.mode === "manual" ? "refunds.noteManual" : "refunds.noteGateway")}
        </Text>
      )}
      {actions.length === 0 &&
        (refund.status === "requested" || refund.status === "approved") &&
        !shop.permissions.includes("refunds.approve") && (
          <Text className="text-sm text-slate-700">{t("refunds.readOnly")}</Text>
        )}
      {actions.length > 0 && (
        <View className="gap-2">
          {needsReason && (
            <View className="gap-1">
              <Text className="text-sm text-slate-700">{t("refunds.reasonLabel")}</Text>
              <TextInput
                value={reason}
                onChangeText={(v) => {
                  setReason(v);
                  setReasonError(null);
                }}
                maxLength={500}
                className={inputClass}
              />
            </View>
          )}
          {reasonError && <ErrorText>{reasonError}</ErrorText>}
          {actions.map((a) => (
            <Btn
              key={a}
              primary={a === "approve" || a === "complete"}
              busy={busy}
              label={busy ? t("refunds.working") : t(`refunds.${a}`)}
              onPress={() => run(a)}
            />
          ))}
        </View>
      )}
      {failure && <ErrorText>{errorMessage(failure)}</ErrorText>}
    </View>
  );
}
