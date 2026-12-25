import { newIdempotencyKey } from "@chatdukan/shared";
import type { ShopMembership } from "@chatdukan/shared";
import { useActiveShop, useAskLogisticsAdvice, useDeliveryExceptions, useLogisticsAdvice, useLogisticsAgent, useSetLogisticsAgent } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Share, Text, View } from "react-native";
import { Btn, ErrorText } from "./ui";

/** Delivery problems on the phone (phase 182), the same rules, hooks and texts as the web screen (phase 181). Nothing is sent by itself: the person shares the message. */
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
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("deliveryProblems.title")}</Text>
      {manage && agent.data ? (
        <View className="gap-2">
          <Text className="text-sm text-slate-700">{t(`deliveryProblems.${agent.data.enabled ? "on" : "off"}`)}</Text>
          <Btn label={t(`deliveryProblems.${agent.data.enabled ? "turnOff" : "turnOn"}`)} onPress={() => { if (!toggle.isPending) toggle.mutate(!agent.data.enabled); }} />
        </View>
      ) : null}
      <Btn label={t("deliveryProblems.refresh")} onPress={() => void list.refetch()} />
      {error ? <ErrorText>{errorMessage(error)}</ErrorText> : null}
      {list.data?.exceptions.length === 0 ? <Text className="text-sm text-slate-700">{t("deliveryProblems.empty")}</Text> : null}
      {list.data?.exceptions.map((x) => <Problem key={x.id} shopId={shop.id} row={x} />)}
    </View>
  );
}

function Problem({ shopId, row }: { shopId: string; row: Row }) {
  const t = useTranslation().t as unknown as (k: string) => string;
  const errorMessage = useErrorMessage();
  const ask = useAskLogisticsAdvice(shopId, row.id);
  // One key for this card, so a retry after a lost answer does not start a second run.
  const [requestKey, setRequestKey] = useState(() => newIdempotencyKey());
  const q = useLogisticsAdvice(shopId, row.id, ask.isSuccess ? requestKey : null);
  const advice = q.data?.advice;
  const old = advice ? Date.now() - Date.parse(advice.created_at) >= 24 * 3_600_000 : false;
  const message = advice && advice.ask_for.length > 0 ? `${t("deliveryProblems.message")} ${advice.ask_for.map((f) => t(`deliveryProblems.ask.${f}`)).join(", ")}` : null;
  const ended = ask.isSuccess && !q.isPlaceholderData && q.data?.run_ended === true;
  // The run is over and there is no fresh advice: it failed. A new key makes a new run possible.
  const failed = ended && (!advice || old);
  const again = () => { setRequestKey(newIdempotencyKey()); ask.reset(); };
  const error = q.error ?? ask.error;
  return (
    <View className="gap-2 rounded border border-slate-300 p-3">
      <Text className="text-base font-semibold text-slate-900">{t(`deliveryProblems.kind.${row.kind}`)}</Text>
      <Text className="text-sm text-slate-700">{t("deliveryProblems.order")} #{row.order_number} · {t("deliveryProblems.found")} {new Date(row.detected_at).toLocaleString()}</Text>
      {advice ? (
        <View className="gap-2 rounded bg-slate-100 p-3">
          <Text className="font-semibold text-slate-900">{t(`deliveryProblems.action.${advice.action}`)}</Text>
          {message ? <Text className="text-sm text-slate-900">{message}</Text> : null}
          {message ? <Btn label={t("deliveryProblems.share")} onPress={() => void Share.share({ message })} /> : null}
          <Text className="text-sm text-slate-700">{t("deliveryProblems.advised")} {new Date(advice.created_at).toLocaleString()}. {t("deliveryProblems.check")}</Text>
        </View>
      ) : null}
      {ask.isSuccess && !ended ? (
        <View className="gap-2">
          <Text accessibilityRole="alert" className="text-sm text-slate-700">{t("deliveryProblems.asked")}</Text>
          <Btn label={t("deliveryProblems.refresh")} onPress={() => void q.refetch()} />
        </View>
      ) : !failed && q.isSuccess && (!advice || old) ? (
        <View className="gap-2">
          <Btn label={t(`deliveryProblems.${advice ? "again" : "get"}`)} onPress={() => { if (!ask.isPending) ask.mutate(requestKey); }} />
          <Text className="text-sm text-slate-700">{t("deliveryProblems.cost")}</Text>
        </View>
      ) : null}
      {failed ? (
        <View className="gap-2">
          <ErrorText>{t("deliveryProblems.failed")}</ErrorText>
          <Btn label={t("deliveryProblems.again")} onPress={again} />
        </View>
      ) : null}
      {error ? <ErrorText>{errorMessage(error)}</ErrorText> : null}
    </View>
  );
}
