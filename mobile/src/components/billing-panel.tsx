import { useActiveShop, useBillingState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";

const METERS = {
  ai_message: "billing.meterAiMessage",
  voice_minute: "billing.meterVoiceMinute",
  image_analysis: "billing.meterImageAnalysis",
  template_message: "billing.meterTemplateMessage",
  sms: "billing.meterSms",
  assistant_run: "billing.meterAssistantRun",
} as const;

const STATUSES = {
  trialing: "billing.statusTrialing",
  active: "billing.statusActive",
  past_due: "billing.statusPastDue",
  grace: "billing.statusGrace",
  canceled: "billing.statusCanceled",
  expired: "billing.statusExpired",
  paused: "billing.statusPaused",
} as const;

/** Phase 232: the shop's plan and use on the phone. Read only, same states as the web screen. */
export function BillingPanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("billing.read") ? activeShop.id : null;
  const state = useBillingState(shopId);
  if (shopId === null) return null;
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("billing.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>;
  const { plan, status, ends_at, enforced, in_force, meters } = state.data;
  if (!plan) return <Text className="mt-2 text-sm text-slate-700">{t("billing.noPlan")}</Text>;

  return (
    <View className="mt-2">
      <Text className="text-lg font-semibold text-slate-900">{t("billing.title")}</Text>
      <View className="mt-2 rounded border border-slate-200 p-4">
        <Text className="text-sm font-semibold text-slate-900">{t("billing.plan", { name: plan.code === "trial" ? t("billing.trial") : plan.name })}</Text>
        {status && <Text className="mt-1 text-sm text-slate-700">{t(STATUSES[status])}</Text>}
        {ends_at && <Text className="mt-1 text-sm text-slate-700">{t("billing.endsAt", { date: new Date(ends_at).toLocaleDateString(i18n.language) })}</Text>}
      </View>
      {!enforced && <View className="mt-3 rounded bg-slate-100 p-3"><Text className="text-sm text-slate-700">{t("billing.notEnforced")}</Text></View>}
      {enforced && !in_force && <View className="mt-3 rounded bg-red-50 p-3"><Text accessibilityRole="alert" className="text-sm text-red-700">{t("billing.stopped")}</Text></View>}
      {meters.map(({ meter, used, limit, near_limit, extra }) => (
        <View key={meter} className="mt-3 rounded border border-slate-200 p-4">
          <Text className="text-sm font-semibold text-slate-900">{t(METERS[meter])}</Text>
          {extra > 0 && <Text className="mt-1 text-sm text-slate-700">{t("billing.extra", { extra })}</Text>}
          <Text className="mt-1 text-sm text-slate-700">{limit === null ? t("billing.unlimited", { used }) : limit === 0 ? t("billing.notIncluded") : t("billing.used", { used, limit })}</Text>
          {limit !== null && limit > 0 && (
            <>
              <View accessible={false} className="mt-2 h-2 flex-row overflow-hidden rounded bg-slate-200">
                <View className="bg-slate-900" style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
              </View>
              {(used >= limit || near_limit) && <Text className="mt-1 text-sm text-amber-900">{used >= limit ? t("billing.full") : t("billing.near")}</Text>}
            </>
          )}
        </View>
      ))}
    </View>
  );
}
