"use client";

import { DASHBOARD_ROOT, PRODUCT_NAME } from "@chatdukan/shared";
import { useAuth, useHealth } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AuthForm } from "./auth-form";
import { CountryList } from "./country-list";
import { LanguageSwitcher } from "./language-switcher";

export default function HomePage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const health = useHealth();
  const { status } = useAuth();
  const router = useRouter();

  // A signed-in person goes straight to the dashboard (phase 12).
  useEffect(() => {
    if (status === "signedIn") router.replace(DASHBOARD_ROOT);
  }, [status, router]);

  return (
    <main className="mx-auto max-w-xl p-8 text-start">
      <h1 className="text-2xl font-semibold">{t("welcome", { productName: PRODUCT_NAME })}</h1>
      <p className="mt-4 text-sm">
        {health.isPending && t("server.checking")}
        {health.isError && errorMessage(health.error)}
        {health.isSuccess && t("server.ok", { version: health.data.version })}
      </p>
      {status === "loading" && <p className="mt-6 text-sm">{t("auth.loading")}</p>}
      {status === "signedOut" && <AuthForm google />}
      {status === "signedIn" && <p className="mt-6 text-sm">{t("auth.loading")}</p>}
      <LanguageSwitcher />
      <CountryList />
    </main>
  );
}
