import { useSmsConsent } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";
import { Btn, ErrorText } from "./ui";

/** Phase 219: the shop records that the customer agreed to order SMS, or takes it back. */
export function SmsConsent({ shopId, customerId }: { shopId: string; customerId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { state, save } = useSmsConsent(shopId, customerId);
  if (state.isPending) return <Text className="text-sm text-slate-700">{t("sms.loading")}</Text>;
  if (state.isError) return <ErrorText>{errorMessage(state.error)}</ErrorText>;
  return (
    <View className="gap-2 rounded border border-slate-200 p-3">
      <Text className="text-sm text-slate-900">{state.data ? t("smsConsent.yes") : t("smsConsent.no")}</Text>
      {!state.data && <Text className="text-sm text-slate-600">{t("smsConsent.ask")}</Text>}
      {save.isError && <ErrorText>{errorMessage(save.error)}</ErrorText>}
      <Btn busy={save.isPending} label={state.data ? t("smsConsent.remove") : t("smsConsent.record")} onPress={() => save.mutate(!state.data)} />
    </View>
  );
}
