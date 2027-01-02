import { PRODUCT_NAME } from "@chatdukan/shared";
import { useAuth, useHealth } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { ScrollView, Text } from "react-native";
import { AccessGate } from "../src/components/access-gate";
import { AuthForm } from "../src/components/auth-form";
import { MobileShell } from "../src/components/mobile-shell";
import { CountryList } from "../src/components/country-list";
import { LanguageSwitcher } from "../src/components/language-switcher";
import { ThemeSwitcher } from "../src/components/theme-switcher";
import { LegalLinks } from "../src/components/legal-links";

export default function HomeScreen() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const health = useHealth();
  const { status } = useAuth();

  // A signed-in person sees the app shell behind the server's access check (second factor, verified email).
  if (status === "signedIn") {
    return (
      <AccessGate>
        <MobileShell />
      </AccessGate>
    );
  }

  return (
    <ScrollView className="flex-1 bg-white" contentContainerClassName="p-8 pt-16">
      <Text className="text-2xl font-semibold text-slate-900">
        {t("welcome", { productName: PRODUCT_NAME })}
      </Text>
      <Text className="mt-4 text-sm text-slate-700">
        {health.isPending && t("server.checking")}
        {health.isError && errorMessage(health.error)}
        {health.isSuccess && t("server.ok", { version: health.data.version })}
      </Text>
      {status === "loading" && <Text className="mt-6 text-sm text-slate-700">{t("auth.loading")}</Text>}
      {status === "signedOut" && <AuthForm />}
      <LanguageSwitcher />
      <ThemeSwitcher />
      <LegalLinks />
      <CountryList />
    </ScrollView>
  );
}
