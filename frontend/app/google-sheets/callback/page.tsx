"use client";

import { DASHBOARD_ROOT, googleSheetsCompleteRequestSchema } from "@chatdukan/shared";
import { useActiveShop, useAuth, useCompleteGoogleSheets } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AccessGate } from "../../access-gate";
import { AuthForm } from "../../auth-form";
import { LanguageSwitcher } from "../../language-switcher";
import { rememberedSheetsShop, shopIdFromSheetsState } from "../pending-shop";

function Finish() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const { activeShop, isLoading } = useActiveShop();
  const { mutate, error, isError } = useCompleteGoogleSheets();
  const sent = useRef(false);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    // The code from Google works once, so it is sent once.
    if (sent.current || isLoading) return;
    const query = new URLSearchParams(window.location.search);
    const shopId = shopIdFromSheetsState(query.get("state")) ?? rememberedSheetsShop() ?? activeShop?.id;
    if (!shopId) return;
    sent.current = true;
    // Google adds more parameters (scope, ...); only these two are sent. No code means the person said no.
    const body = googleSheetsCompleteRequestSchema.safeParse({ code: query.get("code"), state: query.get("state") });
    if (!body.success) {
      setRefused(true);
      return;
    }
    mutate({ shopId, body: body.data }, { onSuccess: () => router.replace(`${DASHBOARD_ROOT}/google-sheets`) });
  }, [isLoading, activeShop, mutate, router]);

  if (isError || refused) {
    return (
      <section className="rounded border border-slate-200 p-4 text-sm">
        <p role="alert" className="text-red-700">{refused ? t("googleSheets.cancelled") : errorMessage(error)}</p>
        <Link href={`${DASHBOARD_ROOT}/google-sheets`} className="mt-3 inline-block underline">{t("googleSheets.back")}</Link>
      </section>
    );
  }
  return <p className="text-sm">{t("googleSheets.connecting")}</p>;
}

/** Redirect URI of the Google OAuth client (docs/19). A signed-out person signs in ON this page, so the address is kept. */
export default function GoogleSheetsCallbackPage() {
  const { t } = useTranslation();
  const { status } = useAuth();
  if (status === "signedIn") {
    return (
      <AccessGate>
        <main className="mx-auto max-w-xl p-6 text-start">
          <Finish />
        </main>
      </AccessGate>
    );
  }
  return (
    <main className="mx-auto max-w-xl p-6 text-start">
      <h1 className="text-2xl font-semibold">{t("googleSheets.title")}</h1>
      {status === "signedOut" ? (
        <>
          <p className="mt-3 text-sm text-slate-600">{t("googleSheets.signInFirst")}</p>
          <AuthForm />
          <LanguageSwitcher />
        </>
      ) : (
        <p className="mt-3 text-sm">{t("auth.loading")}</p>
      )}
    </main>
  );
}
