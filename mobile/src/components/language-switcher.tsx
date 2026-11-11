import { useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { Pressable, Text, View } from "react-native";

export function LanguageSwitcher() {
  const { t } = useTranslation();
  const { language, supported, setLanguage } = useLanguage();

  return (
    <View className="mt-6">
      <Text className="text-sm font-medium text-slate-600">{t("language.title")}</Text>
      <View className="mt-2 flex-row gap-2">
        {supported.map((l) => {
          const active = l.code === language;
          return (
            <Pressable
              key={l.code}
              onPress={() => setLanguage(l.code)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className={`rounded border px-3 py-1 ${
                active ? "border-slate-900 bg-slate-900" : "border-slate-300"
              }`}
            >
              <Text className={`text-sm ${active ? "text-white" : "text-slate-900"}`}>
                {l.nameNative}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
