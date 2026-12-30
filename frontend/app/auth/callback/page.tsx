"use client";

import { mapAuthError } from "@chatdukan/shared";
import type { AuthFailure } from "@chatdukan/shared";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { completeGoogleSignIn } from "../../../lib/supabase-auth";

/** Where Google sign-in returns. The one-time code is exchanged once and removed from the address bar. */
export default function AuthCallbackPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const url = window.location.href;
    window.history.replaceState(null, "", window.location.pathname);
    completeGoogleSignIn(url)
      .then(() => router.replace("/"))
      .catch((e: unknown) => setFailure(mapAuthError(e)));
  }, [router]);

  return (
    <main className="mx-auto max-w-xl p-8 text-start">
      {failure ? (
        <>
          <p role="alert" className="text-sm text-red-700">
            {errorMessage(failure)}
          </p>
          <Link href="/" className="mt-4 inline-block text-sm underline">
            {t("auth.backToSignIn")}
          </Link>
        </>
      ) : (
        <p role="status" className="text-sm">
          {t("auth.signingIn")}
        </p>
      )}
    </main>
  );
}
