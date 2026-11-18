"use client";

import { normalizeTotpCode } from "@chatdukan/shared";
import type { TotpEnrollment } from "@chatdukan/shared";
import { useMfaActions, useMfaState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

/** Turn two-step verification on or off. Optional for shop users (docs/03 section 2). */
export function MfaPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useMfaState();
  const { start, verifyEnrollment, remove } = useMfaActions();
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);

  const factors = state.data?.factors ?? [];

  async function onStart() {
    setMessage(null);
    setNotice(null);
    try {
      setEnrollment(await start.mutateAsync(t("auth.mfa.device")));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  async function onVerify() {
    if (!enrollment) return;
    setMessage(null);
    if (normalizeTotpCode(code) === null) return setMessage(t("auth.mfa.codeRule"));
    try {
      await verifyEnrollment.mutateAsync({ factorId: enrollment.factorId, code });
      setEnrollment(null);
      setCode("");
      setNotice(t("auth.mfa.turnedOn"));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  async function onRemove(id: string) {
    if (confirmingRemove !== id) return setConfirmingRemove(id);
    setConfirmingRemove(null);
    setMessage(null);
    try {
      await remove.mutateAsync(id);
      setNotice(t("auth.mfa.removed"));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  const busy = start.isPending || verifyEnrollment.isPending || remove.isPending;

  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <h2 className="text-lg font-semibold">{t("auth.mfa.title")}</h2>
      <p className="mt-1 text-slate-600">{t("auth.mfa.intro")}</p>
      {state.isError && (
        <p role="alert" className="mt-2 text-red-700">
          {errorMessage(state.error)}
        </p>
      )}
      {state.isSuccess && factors.length === 0 && <p className="mt-2">{t("auth.mfa.none")}</p>}
      {factors.length > 0 && (
        <>
          <ul className="mt-2 flex flex-col gap-2">
            {factors.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2">
                <span>
                  {t("auth.mfa.enrolled")}: {f.friendlyName ?? f.id.slice(0, 8)}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRemove(f.id)}
                  className="rounded border border-slate-300 px-2 py-1 disabled:opacity-50"
                >
                  {confirmingRemove === f.id ? t("auth.mfa.confirmRemove") : t("auth.mfa.remove")}
                </button>
              </li>
            ))}
          </ul>
          {factors.length === 1 && (
            <p className="mt-2 text-amber-800">{t("auth.mfa.lostDevice")}</p>
          )}
        </>
      )}
      {!enrollment && state.isSuccess && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void onStart()}
          className="mt-3 rounded bg-slate-900 px-3 py-2 text-white disabled:opacity-50"
        >
          {start.isPending
            ? t("auth.mfa.working")
            : factors.length === 0
              ? t("auth.mfa.setUp")
              : t("auth.mfa.addAnother")}
        </button>
      )}
      {enrollment && (
        <div className="mt-3 flex flex-col gap-3">
          <p>{t("auth.mfa.scanQr")}</p>
          {enrollment.qrCode && (
            // A data URL made by the auth service. Rendered as an image, never inserted as HTML.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={enrollment.qrCode} alt="" width={180} height={180} className="self-start" />
          )}
          <p>{t("auth.mfa.enterKey")}</p>
          <code dir="ltr" className="select-all break-all rounded bg-slate-100 p-2">
            {enrollment.secret}
          </code>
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
          <button
            type="button"
            disabled={busy}
            onClick={() => void onVerify()}
            className="rounded bg-slate-900 p-2 text-white disabled:opacity-50"
          >
            {t("auth.mfa.confirm")}
          </button>
        </div>
      )}
      {message && (
        <p role="alert" className="mt-2 text-red-700">
          {message}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-2 text-slate-700">
          {notice}
        </p>
      )}
    </section>
  );
}
