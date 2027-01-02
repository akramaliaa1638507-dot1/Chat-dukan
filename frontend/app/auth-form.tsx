"use client";

import { AuthFailure, checkCredentials } from "@chatdukan/shared";
import { useAuth, useResendCooldown } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { FormEvent } from "react";

type Mode = "signIn" | "signUp" | "forgot";

/** Errors that say nothing about whether an account exists, so they may be shown on the reset form. */
const SHOWN_ON_RESET: readonly string[] = ["rate_limited", "network_error", "auth_not_configured"];

/** `google` is off where a redirect away would break the page (embedded Shopify, the Sheets callback). */
export function AuthForm({ google = false, initialMode = "signIn" }: { google?: boolean; initialMode?: "signIn" | "signUp" }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { signIn, signInWithGoogle, signUp, requestPasswordReset, resendConfirmation, initError } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Set when this email still needs its confirmation mail; shows the "send again" button. */
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cooldown = useResendCooldown();

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
    setNotice(null);
    setUnconfirmedEmail(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    setNotice(null);
    if (mode === "forgot") {
      if (checkCredentials({ email, password: "12345678" }) === "email") return setMessage(t("auth.invalidEmail"));
      setBusy(true);
      try {
        await requestPasswordReset(email.trim(), `${window.location.origin}/auth/reset`);
        setNotice(t("auth.resetSent"));
      } catch (e) {
        // The same answer for "no such account" and "mail sent", so nobody can probe which emails exist.
        if (e instanceof AuthFailure && SHOWN_ON_RESET.includes(e.code)) setMessage(errorMessage(e));
        else setNotice(t("auth.resetSent"));
      } finally {
        setBusy(false);
      }
      return;
    }
    const bad = checkCredentials({ email, password });
    if (bad === "email") return setMessage(t("auth.invalidEmail"));
    if (bad === "password") return setMessage(t("auth.passwordRule"));
    setBusy(true);
    try {
      if (mode === "signIn") {
        await signIn(email.trim(), password);
      } else {
        const result = await signUp(email.trim(), password);
        if (result.needsEmailConfirmation) {
          setNotice(t("auth.checkEmail"));
          setUnconfirmedEmail(email.trim());
          cooldown.start();
        }
      }
    } catch (e) {
      setMessage(errorMessage(e));
      if (e instanceof AuthFailure && e.code === "email_not_confirmed") setUnconfirmedEmail(email.trim());
    } finally {
      setBusy(false);
    }
  }

  async function onGoogle() {
    setMessage(null);
    setNotice(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      // The browser is leaving for Google; the button stays disabled.
    } catch (e) {
      setMessage(errorMessage(e));
      setBusy(false);
    }
  }

  async function onResend() {
    if (!unconfirmedEmail || cooldown.secondsLeft > 0) return;
    setMessage(null);
    setBusy(true);
    try {
      await resendConfirmation(unconfirmedEmail);
      cooldown.start();
      setNotice(t("auth.resendDone"));
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const shown = message ?? (initError ? errorMessage(initError) : null);

  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3" noValidate>
      {mode === "forgot" && <h2 className="text-lg font-semibold">{t("auth.forgotTitle")}</h2>}
      <label className="text-sm">
        {t("auth.email")}
        <input
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 block w-full rounded border border-slate-300 p-2"
        />
      </label>
      {mode !== "forgot" && (
        <label className="text-sm">
          {t("auth.password")}
          <input
            type="password"
            autoComplete={mode === "signIn" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 block w-full rounded border border-slate-300 p-2"
          />
        </label>
      )}
      {shown && (
        <p role="alert" className="text-sm text-red-700">
          {shown}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-slate-700">
          {notice}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="rounded bg-slate-900 p-2 text-sm text-white disabled:opacity-50"
      >
        {mode === "signIn" ? t("auth.signIn") : mode === "signUp" ? t("auth.signUp") : t("auth.sendResetLink")}
      </button>
      {google && mode !== "forgot" && (
        <>
          <p className="text-center text-xs text-slate-500">{t("auth.or")}</p>
          <button
            type="button"
            onClick={() => void onGoogle()}
            disabled={busy}
            className="rounded border border-slate-300 bg-white p-2 text-sm font-medium text-slate-900 disabled:opacity-50"
          >
            {t("auth.continueWithGoogle")}
          </button>
        </>
      )}
      {unconfirmedEmail && mode !== "forgot" && (
        <button
          type="button"
          onClick={() => void onResend()}
          disabled={busy || cooldown.secondsLeft > 0}
          className="text-start text-sm text-slate-700 underline disabled:no-underline disabled:opacity-60"
        >
          {cooldown.secondsLeft > 0 ? t("auth.resendWait", { seconds: cooldown.secondsLeft }) : t("auth.resendEmail")}
        </button>
      )}
      {mode === "signIn" && (
        <button type="button" onClick={() => switchMode("forgot")} className="text-start text-sm text-slate-600 underline">
          {t("auth.forgotPassword")}
        </button>
      )}
      {mode === "forgot" ? (
        <button type="button" onClick={() => switchMode("signIn")} className="text-start text-sm text-slate-600 underline">
          {t("auth.backToSignIn")}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => switchMode(mode === "signIn" ? "signUp" : "signIn")}
          className="text-start text-sm text-slate-600 underline"
        >
          {mode === "signIn" ? t("auth.switchToSignUp") : t("auth.switchToSignIn")}
        </button>
      )}
    </form>
  );
}
