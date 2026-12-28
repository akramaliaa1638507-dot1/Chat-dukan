import { useActiveShop, useSaveSmsSettings, useSmsSettings } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Pressable, Text, View } from "react-native";

/** Phase 218: order SMS on or off, its language, and whether we approved it. */
export function SmsPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("integrations.manage") ? activeShop.id : null;
  const state = useSmsSettings(shopId);
  const save = useSaveSmsSettings();
  if (shopId === null) return null;
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("sms.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>;
  const { enabled, language, approved } = state.data;

  return (
    <View className="mt-2 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("sms.title")}</Text>
      <Text className="mt-2 text-sm text-slate-600">{t("sms.intro")}</Text>
      {enabled && <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{approved ? t("sms.approved") : t("sms.waiting")}</Text></View>}
      <Text className="mt-4 text-sm text-slate-900">{t("sms.language")}</Text>
      <View className="mt-1 flex-row gap-2">
        {(["ur", "en"] as const).map((code) => (
          <Pressable
            key={code}
            accessibilityRole="button"
            accessibilityState={{ selected: language === code, disabled: save.isPending }}
            disabled={save.isPending}
            onPress={() => save.mutate({ shopId, body: { enabled, language: code } })}
            className={`rounded border px-4 py-3 ${language === code ? "border-slate-900 bg-slate-100" : "border-slate-300"}`}
          >
            <Text className="text-sm text-slate-900">{code === "ur" ? "اردو" : "English"}</Text>
          </Pressable>
        ))}
      </View>
      {save.isError && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(save.error)}</Text>}
      <Pressable accessibilityRole="button" accessibilityState={{ busy: save.isPending }} disabled={save.isPending} onPress={() => save.mutate({ shopId, body: { enabled: !enabled, language } })} className="mt-4 items-center rounded bg-slate-900 px-3 py-3">
        <Text className="text-sm text-white">{enabled ? t("sms.turnOff") : t("sms.turnOn")}</Text>
      </Pressable>
    </View>
  );
}
