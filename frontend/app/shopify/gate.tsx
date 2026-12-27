"use client";

import { useAuth } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import type { ReactNode } from "react";
import { AccessGate } from "../access-gate";
import { AuthForm } from "../auth-form";
import { LanguageSwitcher } from "../language-switcher";

/**
 * The two pages Shopify opens. A signed-out person signs in ON this page, so the signed query in the address is not lost
 * by a redirect. After sign-in the usual access check applies.
 */
export function ShopifyGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { status } = useAuth();
  if (status === "signedIn") {
    return (
      <AccessGate>
        <main className="mx-auto max-w-xl p-6 text-start">{children}</main>
      </AccessGate>
    );
  }
  return (
    <main className="mx-auto max-w-xl p-6 text-start">
      <h1 className="text-2xl font-semibold">{t("shopify.title")}</h1>
      {status === "signedOut" ? (
        <>
          <p className="mt-3 text-sm text-slate-600">{t("shopify.signInFirst")}</p>
          <AuthForm />
          <LanguageSwitcher />
        </>
      ) : (
        <p className="mt-3 text-sm">{t("auth.loading")}</p>
      )}
    </main>
  );
}
