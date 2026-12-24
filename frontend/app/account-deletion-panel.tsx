"use client";

import { buildChoices, buildRequest, normalizeTotpCode } from "@chatdukan/shared";
import type { FlowPick } from "@chatdukan/shared";
import {
  useAccountDeletion,
  useAccountDeletionShops,
  useMfaActions,
  useMfaState,
  useRequestAccountDeletion,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { FormEvent } from "react";

type Step = "closed" | "intro" | "shops" | "confirm";

/**
 * Phase 164: delete my account (docs/13). Three steps: what happens, what happens to the shops I own alone (skipped when there are none),
 * and the confirmation (a fresh two-step code, then the word DELETE). The server decides everything again; this screen only collects the answers.
 */
export function AccountDeletionPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const current = useAccountDeletion();
  const [step, setStep] = useState<Step>("closed");
  const shopsQuery = useAccountDeletionShops(step !== "closed");
  const mfa = useMfaState();
  const { challenge } = useMfaActions();
  const request = useRequestAccountDeletion();
  const [picks, setPicks] = useState<Record<string, FlowPick | undefined>>({});
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  if (current.data?.request) return null; // the waiting screen (DeletionGate) takes over
  const shops = shopsQuery.data?.shops ?? [];
  const factors = mfa.data?.factors ?? [];
  const factorId = factors[0]?.id ?? null;

  if (step === "closed") {
    return (
      <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
        <button
          type="button"
          onClick={() => setStep("intro")}
          className="rounded border border-red-300 px-3 py-1 text-red-700"
        >
          {t("accountDeletion.open")}
        </button>
      </section>
    );
  }

  const close = () => {
    setStep("closed");
    setMessage(null);
    setCode("");
    setWord("");
  };

  if (shopsQuery.isPending) return <p className="mt-6 text-sm">{t("accountDeletion.loading")}</p>;
  if (shopsQuery.isError) {
    return (
      <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
        <p role="alert" className="text-red-700">
          {errorMessage(shopsQuery.error)}
        </p>
        <button
          type="button"
          onClick={close}
          className="mt-3 rounded border border-slate-300 px-3 py-1"
        >
          {t("accountDeletion.back")}
        </button>
      </section>
    );
  }

  if (step === "intro") {
    return (
      <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
        <h2 className="text-lg font-semibold">{t("accountDeletion.title")}</h2>
        <p className="mt-1 text-slate-600">{t("accountDeletion.intro")}</p>
        <p className="mt-3">{t("accountDeletion.erased")}</p>
        <p className="mt-2">{t("accountDeletion.kept")}</p>
        {shops.length > 0 && <p className="mt-2">{t("accountDeletion.shopsNote")}</p>}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setStep(shops.length > 0 ? "shops" : "confirm")}
            className="rounded border border-slate-300 px-3 py-1"
          >
            {t("accountDeletion.continue")}
          </button>
          <button
            type="button"
            onClick={close}
            className="rounded px-3 py-1 text-slate-600 underline"
          >
            {t("accountDeletion.back")}
          </button>
        </div>
      </section>
    );
  }

  if (step === "shops") {
    const ready = buildChoices(shops, picks) !== null;
    return (
      <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
        <h2 className="text-lg font-semibold">{t("accountDeletion.shopsTitle")}</h2>
        {shops.map((s) => {
          const p = picks[s.shop_id];
          const none = s.candidates.length === 0;
          return (
            <fieldset key={s.shop_id} className="mt-3 rounded border border-slate-200 p-3">
              <legend className="px-1 font-medium">{s.shop_name}</legend>
              <label className={`flex items-center gap-2 ${none ? "text-slate-500" : ""}`}>
                <input
                  type="radio"
                  name={`shop-${s.shop_id}`}
                  disabled={none}
                  checked={p?.choice === "transfer"}
                  onChange={() =>
                    setPicks({
                      ...picks,
                      [s.shop_id]: {
                        choice: "transfer",
                        newOwnerUserId: s.candidates[0]?.user_id ?? "",
                      },
                    })
                  }
                />
                {none ? t("accountDeletion.noCandidate") : t("accountDeletion.shopGive")}
              </label>
              {p?.choice === "transfer" && (
                <select
                  aria-label={t("accountDeletion.pickMember")}
                  value={p.newOwnerUserId}
                  onChange={(e) =>
                    setPicks({
                      ...picks,
                      [s.shop_id]: { choice: "transfer", newOwnerUserId: e.target.value },
                    })
                  }
                  className="mt-2 block w-full rounded border border-slate-300 p-2"
                >
                  {s.candidates.map((c) => (
                    <option key={c.user_id} value={c.user_id}>
                      {c.display_name ?? c.user_id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              )}
              <label className="mt-2 flex items-center gap-2">
                <input
                  type="radio"
                  name={`shop-${s.shop_id}`}
                  checked={p?.choice === "close"}
                  onChange={() => setPicks({ ...picks, [s.shop_id]: { choice: "close" } })}
                />
                {t("accountDeletion.shopClose")}
              </label>
            </fieldset>
          );
        })}
        <p className="mt-3 text-slate-600">{t("accountDeletion.closedNote")}</p>
        {message && (
          <p role="alert" className="mt-2 text-red-700">
            {message}
          </p>
        )}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() =>
              ready
                ? (setMessage(null), setStep("confirm"))
                : setMessage(t("accountDeletion.pickAll"))
            }
            className="rounded border border-slate-300 px-3 py-1"
          >
            {t("accountDeletion.continue")}
          </button>
          <button
            type="button"
            onClick={() => setStep("intro")}
            className="rounded px-3 py-1 text-slate-600 underline"
          >
            {t("accountDeletion.back")}
          </button>
        </div>
      </section>
    );
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const choices = buildChoices(shops, picks);
    if (choices === null) return setMessage(t("accountDeletion.pickAll"));
    if (factorId === null) return setMessage(t("accountDeletion.noSecondFactor"));
    if (normalizeTotpCode(code) === null) return setMessage(t("auth.mfa.codeRule"));
    const body = buildRequest(choices, word);
    if (body === null) return setMessage(t("accountDeletion.typeLabel"));
    try {
      await challenge.mutateAsync({ factorId, code });
      await request.mutateAsync(body);
      setCode("");
      setWord("");
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  const busy = challenge.isPending || request.isPending;
  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <h2 className="text-lg font-semibold">{t("accountDeletion.confirmTitle")}</h2>
      <p className="mt-1 text-slate-600">{t("accountDeletion.confirmIntro")}</p>
      {factorId === null ? (
        <p role="alert" className="mt-3 text-red-700">
          {t("accountDeletion.noSecondFactor")}
        </p>
      ) : (
        <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-3" noValidate>
          <label>
            {t("accountDeletion.codeLabel")}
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
          <label>
            {t("accountDeletion.typeLabel")}
            <input
              value={word}
              onChange={(e) => setWord(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              className="mt-1 block w-full rounded border border-slate-300 p-2"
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
            disabled={busy}
            className="rounded border border-red-300 px-3 py-1 text-red-700 disabled:opacity-50"
          >
            {busy ? t("accountDeletion.submitting") : t("accountDeletion.submit")}
          </button>
        </form>
      )}
      <button
        type="button"
        onClick={() => setStep(shops.length > 0 ? "shops" : "intro")}
        className="mt-3 text-slate-600 underline"
      >
        {t("accountDeletion.back")}
      </button>
    </section>
  );
}
