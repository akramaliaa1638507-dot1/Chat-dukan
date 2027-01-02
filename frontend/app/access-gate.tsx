"use client";

import { useAccessGate, useAccountDeletion, useAuth, useResendCooldown, useSecurity } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { ReactNode } from "react";
import { DeletionGate } from "./deletion-gate";
import { MfaChallenge } from "./mfa-challenge";

const centered = (node: ReactNode) => <main className="mx-auto max-w-xl p-8">{node}</main>;

/**
 * Everything after sign-in sits behind this. The decision comes from the server (GET /v1/me/security),
 * and the screens that call the API (shops) are not even rendered until the server says "open".
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const gate = useAccessGate();
  const security = useSecurity();
  // Phase 295: asked now, beside the security question, so DeletionGate does not start a second wait after the gate opens.
  useAccountDeletion();
  const { user, signOut, resendConfirmation } = useAuth();
  const cooldown = useResendCooldown();
  const [message, setMessage] = useState<string | null>(null);

  if (gate === "loading") return centered(<p className="text-sm">{t("auth.loading")}</p>);
  if (gate === "error") {
    return centered(
      <p role="alert" className="text-sm text-red-700">
        {errorMessage(security.error)}
      </p>,
    );
  }
  if (gate === "mfa_required") return centered(<MfaChallenge />);
  if (gate === "email_not_verified") {
    return centered(
      <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
        <h2 className="text-lg font-semibold">{t("auth.verifyEmailTitle")}</h2>
        <p className="mt-1 text-slate-600">{t("auth.verifyEmailBody")}</p>
        <button
          type="button"
          disabled={cooldown.secondsLeft > 0 || !user?.email}
          onClick={() => {
            if (!user?.email) return;
            setMessage(null);
            resendConfirmation(user.email)
              .then(() => {
                cooldown.start();
                setMessage(t("auth.resendDone"));
              })
              .catch((e: unknown) => setMessage(errorMessage(e)));
          }}
          className="mt-3 rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
        >
          {cooldown.secondsLeft > 0 ? t("auth.resendWait", { seconds: cooldown.secondsLeft }) : t("auth.resendEmail")}
        </button>
        {message && <p role="status" className="mt-2 text-slate-700">{message}</p>}
        <button type="button" onClick={() => void signOut().catch(() => undefined)} className="mt-3 block text-slate-600 underline">
          {t("auth.signOut")}
        </button>
      </section>,
    );
  }
  return <DeletionGate>{children}</DeletionGate>;
}
