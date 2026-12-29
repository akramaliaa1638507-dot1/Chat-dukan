import { canManageAssistant } from "@chatdukan/shared";
import { useActiveShop, useCustomerChat } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";
import { Btn, ErrorText } from "./ui";

/** Phase 264: switch AI replies to customers on or off. Only for people with ai.manage. */
export function CustomerChatPanel() {
  const { activeShop } = useActiveShop();
  if (!activeShop || activeShop.status === "onboarding" || !canManageAssistant(activeShop.permissions)) return null;
  return <Switch shopId={activeShop.id} />;
}

function Switch({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { query, save } = useCustomerChat(shopId);
  const failure = query.error ?? save.error;
  return (
    <View className="gap-2">
      <Text className="text-lg font-semibold text-slate-900">{t("customerChat.title")}</Text>
      <Text className="text-sm text-slate-700">{t("customerChat.intro")}</Text>
      {query.isPending && <Text className="text-sm text-slate-700">{t("customerChat.loading")}</Text>}
      {failure && <ErrorText>{errorMessage(failure)}</ErrorText>}
      {query.data && !query.data.budget_set && <Text className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-slate-900">{t("customerChat.noBudget")}</Text>}
      {query.data && (
        <View className="gap-2">
          <Text className="text-sm font-medium text-slate-900">{t(query.data.enabled ? "customerChat.on" : "customerChat.off")}</Text>
          <Btn label={t(query.data.enabled ? "customerChat.turnOff" : "customerChat.turnOn")} busy={save.isPending} onPress={() => save.mutate(!query.data.enabled)} />
        </View>
      )}
    </View>
  );
}
