import { useTranslation } from "@chatdukan/shared/i18n";
import { View } from "react-native";
import { THEME_CHOICES, chooseTheme, useThemeChoice } from "../theme";
import { Choice } from "./ui";

export function ThemeSwitcher() {
  const { t } = useTranslation();
  const choice = useThemeChoice();
  const labels = { light: t("theme.light"), dark: t("theme.dark"), auto: t("theme.auto") };
  return (
    <View className="mt-6">
      <Choice
        label={t("theme.title")}
        value={choice}
        options={THEME_CHOICES.map((c) => ({ value: c, label: labels[c] }))}
        onChange={(v) => chooseTheme(THEME_CHOICES.find((c) => c === v) ?? "light")}
      />
    </View>
  );
}
