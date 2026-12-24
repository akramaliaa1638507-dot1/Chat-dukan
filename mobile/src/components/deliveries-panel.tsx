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
import { Pressable, Text, TextInput, View } from "react-native";
import { Btn, Choice, ErrorText, inputClass } from "./ui";

const STEP: Partial<Record<DeliveryAction, DeliveryStep>> = {
  pickUp: "pick-up",
  startTransit: "start-transit",
  deliver: "deliver",
  returnBack: "return",
  settle: "settle",
};
const FORMS: readonly DeliveryAction[] = ["assign", "fail", "cancel", "recordCash"];

/**
 * Deliveries on the phone (phase 120, old name 39 part 4), the main screen of a RIDER (delivery.update) and also for the merchant (delivery.assign). Same rules and
 * shared helpers as the web screen: the buttons come from the rules of the server, a rider sees only his own deliveries, and the server checks every move.
 * Big buttons, one step at a time. Written, not run, not tried on a device (brief item 441). The rider's id and the order id are pasted by the merchant until
 * the team and orders screens exist.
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
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("deliveries.title")}</Text>
      <Choice
        value={status}
        onChange={setStatus}
        options={[
          { value: "", label: t("deliveries.all") },
          ...DELIVERY_STATUSES.map((s) => ({ value: s, label: t(`deliveries.status.${s}`) })),
        ]}
      />
      <View className="flex-row flex-wrap gap-2">
        <Btn label={t("deliveries.refresh")} onPress={() => void list.refetch()} />
        {isMerchant && (
          <Btn primary label={t("deliveries.openTitle")} onPress={() => setOpening(true)} />
        )}
      </View>
      {list.isPending && <Text className="text-sm text-slate-700">{t("deliveries.loading")}</Text>}
      {list.isError && <ErrorText>{errorMessage(list.error)}</ErrorText>}
      {list.data && rows.length === 0 && (
        <Text className="text-sm text-slate-700">
          {isMerchant ? t("deliveries.empty") : t("deliveries.emptyRider")}
        </Text>
      )}
      {rows.map((d) => (
        <Pressable
          key={d.id}
          accessibilityRole="button"
          onPress={() => setOpenId(d.id)}
          className="gap-1 rounded border border-slate-300 p-3"
        >
          <View className="flex-row justify-between gap-2">
            <Text className="font-medium text-slate-900">
              {t("deliveries.order")} {d.order_id.slice(0, 8)}
            </Text>
            <Text className="text-sm text-slate-700">{t(`deliveries.status.${d.status}`)}</Text>
          </View>
          {d.cod_amount_minor !== null && (
            <Text className="text-sm text-slate-700">
              {t("deliveries.cashDue")}:{" "}
              {formatMoney({ amount_minor: d.cod_amount_minor, currency: d.currency }, language)}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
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
  return (
    <View className="gap-3">
      <Btn label={t("deliveries.back")} onPress={onBack} />
      <Text className="text-lg font-semibold text-slate-900">{t("deliveries.openTitle")}</Text>
      <Text className="text-sm text-slate-700">{t("deliveries.orderId")}</Text>
      <TextInput
        value={orderId}
        onChangeText={setOrderId}
        autoCapitalize="none"
        autoCorrect={false}
        className={inputClass}
      />
      <Text className="text-sm text-slate-600">{t("deliveries.orderIdHint")}</Text>
      <Choice
        label={t("deliveries.method")}
        value={method}
        onChange={(v) => setMethod(v as DeliveryMethod)}
        options={DELIVERY_METHODS.map((m) => ({
          value: m,
          label: t(`deliveries.methodName.${m}`),
        }))}
      />
      {method === "courier" && (
        <>
          <Text className="text-sm text-slate-700">{t("deliveries.courierKey")}</Text>
          <TextInput
            value={courierKey}
            onChangeText={setCourierKey}
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
        </>
      )}
      {open.isError && <ErrorText>{errorMessage(open.error)}</ErrorText>}
      <Btn
        primary
        busy={open.isPending || orderId.trim() === ""}
        label={t("deliveries.openNow")}
        onPress={() =>
          open.mutate(
            {
              order_id: orderId.trim(),
              method,
              ...(method === "courier" ? { courier_key: courierKey.trim() } : {}),
              idempotency_key: key,
            },
            { onSuccess: (r) => onDone(r.delivery.id) },
          )
        }
      />
    </View>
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
  return (
    <View className="gap-3">
      <Btn label={t("deliveries.back")} onPress={onBack} />
      {one.isPending && <Text className="text-sm text-slate-700">{t("deliveries.loading")}</Text>}
      {one.isError && <ErrorText>{errorMessage(one.error)}</ErrorText>}
      {one.data && (
        <DeliveryCard shop={shop} d={one.data} isMerchant={isMerchant} userId={user?.id ?? ""} />
      )}
      {isMerchant && one.data && (
        <View className="gap-1">
          <Text className="font-semibold text-slate-900">{t("deliveries.history")}</Text>
          {history.data && history.data.events.length === 0 && (
            <Text className="text-sm text-slate-700">{t("deliveries.historyEmpty")}</Text>
          )}
          {history.data?.events.map((e, i) => (
            <Text key={i} className="text-sm text-slate-700">
              {e.from_status ? t(`deliveries.status.${e.from_status}`) : "-"} →{" "}
              {t(`deliveries.status.${e.to_status}`)} · {t(`deliveries.by.${e.actor_type}`)} ·{" "}
              {new Date(e.created_at).toLocaleString()}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text className="text-sm text-slate-600">{label}</Text>
      <Text className="flex-1 text-end text-sm text-slate-900">{value}</Text>
    </View>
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
    <View className="gap-3 rounded border border-slate-300 p-3">
      <View className="flex-row justify-between gap-2">
        <Text className="font-medium text-slate-900">
          {t("deliveries.order")} {d.order_id.slice(0, 8)}
        </Text>
        <Text className="text-sm text-slate-900">{t(`deliveries.status.${d.status}`)}</Text>
      </View>
      <Row label={t("deliveries.method")} value={t(`deliveries.methodName.${d.method}`)} />
      {d.assignee_user_id && (
        <Row label={t("deliveries.rider")} value={d.assignee_user_id.slice(0, 8)} />
      )}
      {d.cod_amount_minor !== null && (
        <Row label={t("deliveries.cashDue")} value={money(d.cod_amount_minor)} />
      )}
      {d.cod_collected_minor !== null && (
        <Row label={t("deliveries.cashCollected")} value={money(d.cod_collected_minor)} />
      )}
      <Row label={t("deliveries.attempts")} value={String(d.attempts)} />
      {d.failure_reason_code && (
        <Row
          label={t("deliveries.failureReason")}
          value={t(`deliveries.reasons.${d.failure_reason_code}`)}
        />
      )}
      {d.status_reason && <Row label={t("deliveries.cancelReason")} value={d.status_reason} />}
      {gap && gap.shortMinor > 0 && (
        <Text className="text-sm text-amber-800">
          {t("deliveries.cashShort", { amount: money(gap.shortMinor) })}
        </Text>
      )}
      {gap && gap.overMinor > 0 && (
        <Text className="text-sm text-slate-700">
          {t("deliveries.cashOver", { amount: money(gap.overMinor) })}
        </Text>
      )}

      {form === null &&
        actions.map((a) => (
          <BigButton
            key={a}
            primary={a === actions[0]}
            busy={busy}
            label={t(`deliveries.action.${a}`)}
            onPress={() => press(a)}
          />
        ))}
      {form !== null && FORMS.includes(form) && (
        <View className="gap-2">
          <Text className="font-semibold text-slate-900">{t(`deliveries.action.${form}`)}</Text>
          {form === "assign" && (
            <>
              <Text className="text-sm text-slate-700">{t("deliveries.riderId")}</Text>
              <TextInput
                value={text}
                onChangeText={setText}
                autoCapitalize="none"
                autoCorrect={false}
                className={inputClass}
              />
              <Text className="text-sm text-slate-600">{t("deliveries.riderIdHint")}</Text>
            </>
          )}
          {form === "fail" && (
            <Choice
              label={t("deliveries.failureReason")}
              value={reason}
              onChange={(r) => setReason(r as typeof reason)}
              options={DELIVERY_FAILURE_REASONS.map((r) => ({
                value: r,
                label: t(`deliveries.reasons.${r}`),
              }))}
            />
          )}
          {form === "cancel" && (
            <>
              <Text className="text-sm text-slate-700">{t("deliveries.cancelReason")}</Text>
              <TextInput value={text} onChangeText={setText} className={inputClass} />
            </>
          )}
          {form === "recordCash" && (
            <>
              <Text className="text-sm text-slate-700">
                {t("deliveries.cashAmount")} ({d.currency})
              </Text>
              <TextInput
                value={text}
                onChangeText={setText}
                keyboardType="decimal-pad"
                className={inputClass}
              />
            </>
          )}
          <BigButton
            primary
            busy={busy || (form !== "fail" && form !== "recordCash" && text.trim() === "")}
            label={t("deliveries.confirm")}
            onPress={submit}
          />
          <BigButton busy={busy} label={t("deliveries.close")} onPress={done} />
        </View>
      )}
      {(localError || failed) && <ErrorText>{localError ?? errorMessage(failed?.error)}</ErrorText>}
    </View>
  );
}

/** A full width, tall button: a rider uses it with one thumb, outside. */
function BigButton({
  label,
  onPress,
  busy,
  primary,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      className={`items-center rounded py-3 ${primary ? "bg-slate-900" : "border border-slate-300"}`}
      style={{ opacity: busy ? 0.5 : 1, minHeight: 48 }}
    >
      <Text className={`text-base ${primary ? "text-white" : "text-slate-900"}`}>{label}</Text>
    </Pressable>
  );
}
