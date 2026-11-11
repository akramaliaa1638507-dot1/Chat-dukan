"use client";

import { useAuth, useMe } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

export function AccountPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { user, signOut } = useAuth();
  const me = useMe();

  return (
    <section className="mt-6 rounded border border-slate-200 p-4 text-sm">
      <p>{t("auth.signedInAs", { email: user?.email ?? "" })}</p>
      <p className="mt-1 text-slate-600">
        {me.isPending && t("auth.loading")}
        {me.isError && errorMessage(me.error)}
        {me.isSuccess && t("auth.serverOk")}
      </p>
      <button
        type="button"
        onClick={() => void signOut().catch(() => undefined)}
        className="mt-3 rounded border border-slate-300 px-3 py-1"
      >
        {t("auth.signOut")}
      </button>
    </section>
  );
}
