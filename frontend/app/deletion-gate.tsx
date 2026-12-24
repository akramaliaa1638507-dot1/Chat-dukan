"use client";

import { daysLeft, dueDateLabel } from "@chatdukan/shared";
import { useAccountDeletion, useAuth, useCancelAccountDeletion } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { ReactNode } from "react";

/**
 * Phase 164: while a deletion request waits, the person sees ONLY this screen (keep my account, sign out). The server enforces the same
 * (403 account_deletion_pending on every other call, phase 162); this screen is what the person sees instead of a broken app. If the question
 * itself fails the app is shown: the server refuses the other calls anyway.
 */
export function DeletionGate({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { signOut } = useAuth();
  const current = useAccountDeletion();
  const keep = useCancelAccountDeletion();
  const [message, setMessage] = useState<string | null>(null);

  if (current.isPending)
    return (
      <main className="mx-auto max-w-xl p-8">
        <p className="text-sm">{t("accountDeletion.loading")}</p>
      </main>
    );
  const pending = current.data?.request ?? null;
  if (pending === null) return <>{children}</>;
  return (
    <main className="mx-auto max-w-xl p-8">
      <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
        <h2 className="text-lg font-semibold">{t("accountDeletion.waitingTitle")}</h2>
        <p className="mt-2 rounded bg-amber-50 p-3 text-amber-900">
          {t("accountDeletion.waitingBody", {
            date: dueDateLabel(pending.due_at, i18n.language),
            days: daysLeft(pending.due_at, new Date()),
          })}
        </p>
        {message && (
          <p role="alert" className="mt-2 text-red-700">
            {message}
          </p>
        )}
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={keep.isPending}
            onClick={() => {
              setMessage(null);
              keep.mutate(undefined, { onError: (e) => setMessage(errorMessage(e)) });
            }}
            className="rounded border border-blue-300 px-3 py-1 text-blue-700 disabled:opacity-50"
          >
            {keep.isPending ? t("accountDeletion.keeping") : t("accountDeletion.keep")}
          </button>
          <button
            type="button"
            onClick={() => void signOut().catch(() => undefined)}
            className="rounded border border-slate-300 px-3 py-1"
          >
            {t("auth.signOut")}
          </button>
        </div>
      </section>
    </main>
  );
}
