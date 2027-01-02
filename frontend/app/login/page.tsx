"use client";

import { DASHBOARD_ROOT, PRODUCT_NAME } from "@chatdukan/shared";
import { useAuth } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AuthForm } from "../auth-form";
import { LanguageSwitcher } from "../language-switcher";
import { PasskeyButton } from "../passkey-button";
import { ThemeButton } from "../theme-button";

export default function LoginPage() {
  const { t } = useTranslation();
  const { status } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "signedIn") router.replace(DASHBOARD_ROOT);
  }, [status, router]);
  const signUp = typeof window !== "undefined" && window.location.search.includes("signup");

  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 p-6 text-start">
      <header className="flex items-center justify-between gap-2">
        <Link href="/" className="font-semibold">{PRODUCT_NAME}</Link>
        <ThemeButton />
      </header>
      <h1 className="text-2xl font-semibold">{t("landing.startTitle")}</h1>
      {status === "signedOut" ? (
        <div>
          <AuthForm google initialMode={signUp ? "signUp" : "signIn"} />
          <PasskeyButton />
        </div>
      ) : (
        <p className="text-sm">{t("auth.loading")}</p>
      )}
      <LanguageSwitcher />
      <p className="flex gap-4 text-sm" lang="en" dir="ltr">
        <Link className="underline" href="/privacy">Privacy Policy</Link>
        <Link className="underline" href="/terms">Terms and Conditions</Link>
      </p>
    </main>
  );
}
