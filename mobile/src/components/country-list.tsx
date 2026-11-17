import { useCountries } from "@chatdukan/shared/hooks";
import { useErrorMessage, useLanguage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";

export function CountryList() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const errorMessage = useErrorMessage();
  const countries = useCountries();

  return (
    <View className="mt-6">
      <Text className="text-sm font-medium text-slate-600">{t("countries.title")}</Text>
      {countries.isPending && <Text className="mt-2 text-sm">{t("countries.loading")}</Text>}
      {countries.isError && <Text className="mt-2 text-sm">{errorMessage(countries.error)}</Text>}
      {countries.isSuccess && (
        <View className="mt-2 rounded border border-slate-200">
          {countries.data.countries.map((c) => (
            <View
              key={c.code}
              className="flex-row items-center justify-between gap-3 border-b border-slate-200 p-3"
            >
              <Text className="flex-1 text-sm text-slate-900">
                {language === "ur" || c.nameNative === c.nameEn ? c.nameNative : c.nameEn}
                {"  "}
                <Text className="text-slate-500">{t(`countries.rollout.${c.rollout}`)}</Text>
              </Text>
              <Text
                className={`text-sm ${c.enabled ? "font-medium text-green-700" : "text-slate-500"}`}
              >
                {c.enabled ? t("countries.enabled") : t("countries.notEnabled")}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
