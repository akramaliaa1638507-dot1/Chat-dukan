"use client";

import { checkNewPassword, needsMfaChallenge } from "@chatdukan/shared";
import { useAuth, useMfaState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { MfaChallenge } from "../../mfa-challenge";

/**
 * Where the reset email link lands. The link signs the user in (a short "recovery" session); this page
 * then asks for a new password. If the account has a second factor, the code is asked FIRST, so a
 * stolen mailbox alone cannot take over the account.
 */
export default function ResetPasswordPage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { status, updatePassword } = useAuth();
  const mfa = useMfaState();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const bad = checkNewPassword(password, confirm);
    if (bad === "rule") return setMessage(t("auth.passwordRule"));
    if (bad === "mismatch") return setMessage(t("auth.passwordMismatch"));
    setBusy(true);
    try {
      await updatePassword(password);
      setDone(true);
      setPassword("");
      setConfirm("");
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  let body;
  if (status === "loading" || (status === "signedIn" && mfa.isPending)) {
    body = <p className="mt-6 text-sm">{t("auth.loading")}</p>;
  } else if (status === "signedOut") {
    body = <p className="mt-6 text-sm">{t("auth.linkInvalid")}</p>;
  } else if (mfa.isError) {
    body = (
      <p role="alert" className="mt-6 text-sm text-red-700">
        {errorMessage(mfa.error)}
      </p>
    );
  } else if (mfa.data && needsMfaChallenge(mfa.data)) {
    body = <MfaChallenge />;
  } else if (done) {
    body = (
      <p role="status" className="mt-6 text-sm">
        {t("auth.passwordChanged")}
      </p>
    );
  } else {
    body = (
      <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3" noValidate>
        <label className="text-sm">
          {t("auth.newPassword")}
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>
        <label className="text-sm">
          {t("auth.confirmPassword")}
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>
        {message && (
          <p role="alert" className="text-sm text-red-700">
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-slate-900 p-2 text-sm text-white disabled:opacity-50"
        >
          {t("auth.saveNewPassword")}
        </button>
      </form>
    );
  }

  return (
    <main className="mx-auto max-w-xl p-8 text-start">
      <h1 className="text-2xl font-semibold">{t("auth.setNewPasswordTitle")}</h1>
      {body}
      <Link href="/" className="mt-6 block text-sm text-slate-600 underline">
        {t("auth.backToSignIn")}
      </Link>
    </main>
  );
}
