"use client";

import { normalizeTotpCode } from "@chatdukan/shared";
import { useAuth, useMfaActions, useMfaState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { FormEvent } from "react";

/** Asks for the 6-digit code. Shown whenever the account has a second factor that this session has not used yet. */
export function MfaChallenge() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { signOut } = useAuth();
  const state = useMfaState();
  const { challenge } = useMfaActions();
  const [code, setCode] = useState("");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const factors = state.data?.factors ?? [];
  const chosen = factorId ?? factors[0]?.id ?? null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    if (!chosen) return;
    if (normalizeTotpCode(code) === null) return setMessage(t("auth.mfa.codeRule"));
    try {
      await challenge.mutateAsync({ factorId: chosen, code });
      setCode("");
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <h2 className="text-lg font-semibold">{t("auth.mfa.challengeTitle")}</h2>
      <p className="mt-1 text-slate-600">{t("auth.mfa.challengeIntro")}</p>
      {state.isError && (
        <p role="alert" className="mt-2 text-red-700">
          {errorMessage(state.error)}
        </p>
      )}
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-3" noValidate>
        {factors.length > 1 && (
          <label>
            {t("auth.mfa.device")}
            <select
              value={chosen ?? ""}
              onChange={(e) => setFactorId(e.target.value)}
              className="mt-1 block w-full rounded border border-slate-300 p-2"
            >
              {factors.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.friendlyName ?? f.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("auth.mfa.codeLabel")}
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="mt-1 block w-full rounded border border-slate-300 p-2 tracking-widest"
            dir="ltr"
          />
        </label>
        {message && (
          <p role="alert" className="text-red-700">
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={challenge.isPending || !chosen}
          className="rounded bg-slate-900 p-2 text-white disabled:opacity-50"
        >
          {t("auth.mfa.confirm")}
        </button>
      </form>
      <button
        type="button"
        onClick={() => void signOut().catch(() => undefined)}
        className="mt-3 text-slate-600 underline"
      >
        {t("auth.signOut")}
      </button>
    </section>
  );
}
