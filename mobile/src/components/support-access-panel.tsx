import { SUPPORT_HOURS } from "@chatdukan/shared";
import { useActiveShop, useSetSupportAccess, useSupportAccess } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Pressable, Text, View } from "react-native";

const ACTIONS = { grant: "supportAccess.grant", revoke: "supportAccess.revoke", view: "supportAccess.view" } as const;

/** Phase 252: the same states as the web screen. */
export function SupportAccessPanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("privacy.manage") ? activeShop.id : null;
  const state = useSupportAccess(shopId);
  const set = useSetSupportAccess(shopId);
  if (shopId === null) return null;
  if (state.isPending) return <Text className="text-sm text-slate-700">{t("billing.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="text-sm text-red-700">{errorMessage(state.error)}</Text>;
  const when = (at: string) => new Date(at).toLocaleString(i18n.language);
  const button = (hours: 0 | 1 | 24 | 72, label: string) => (
    <Pressable key={hours} accessibilityRole="button" disabled={set.isPending} onPress={() => set.mutate({ hours })} className="rounded border border-slate-300 p-3">
      <Text className="text-sm text-slate-900">{label}</Text>
    </Pressable>
  );
  return (
    <View className="gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("supportAccess.title")}</Text>
      <Text className="text-sm text-slate-700">{t("supportAccess.help")}</Text>
      <Text className="text-sm font-semibold text-slate-900">{state.data.active_until ? t("supportAccess.on", { date: when(state.data.active_until) }) : t("supportAccess.off")}</Text>
      {SUPPORT_HOURS.map((hours) => button(hours, t("supportAccess.allow", { hours })))}
      {state.data.active_until ? button(0, t("supportAccess.stop")) : null}
      {set.error ? <Text accessibilityRole="alert" className="text-sm text-red-700">{errorMessage(set.error)}</Text> : null}
      {state.data.log.map((l) => <Text key={`${l.at}-${l.action}`} className="text-sm text-slate-900">{when(l.at)}: {t(ACTIONS[l.action])}{l.reason ? ` (${l.reason})` : ""}</Text>)}
    </View>
  );
}
