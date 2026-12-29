"use client";

import { SUPPORT_HOURS } from "@chatdukan/shared";
import { useActiveShop, useSetSupportAccess, useSupportAccess } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

const ACTIONS = { grant: "supportAccess.grant", revoke: "supportAccess.revoke", view: "supportAccess.view" } as const;

/** Phase 252: the owner lets our team look, for a limited time, and sees every look. */
export default function SupportAccessPage() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("privacy.manage") ? activeShop.id : null;
  const state = useSupportAccess(shopId);
  const set = useSetSupportAccess(shopId);
  if (shopId === null) return null;
  const when = (at: string) => new Date(at).toLocaleString(i18n.language);
  return (
    <div className="max-w-2xl text-sm">
      <h1 className="text-2xl font-semibold">{t("supportAccess.title")}</h1>
      <p className="mt-2">{t("supportAccess.help")}</p>
      {state.isPending && <p className="mt-4">{t("billing.loading")}</p>}
      {state.isError && <p role="alert" className="mt-4 text-red-700">{errorMessage(state.error)}</p>}
      {state.data && (
        <>
          <p className="mt-4 font-semibold">{state.data.active_until ? t("supportAccess.on", { date: when(state.data.active_until) }) : t("supportAccess.off")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUPPORT_HOURS.map((hours) => <button key={hours} type="button" className="min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50" disabled={set.isPending} onClick={() => set.mutate({ hours })}>{t("supportAccess.allow", { hours })}</button>)}
            {state.data.active_until && <button type="button" className="min-h-11 rounded bg-slate-900 px-3 text-white disabled:opacity-50" disabled={set.isPending} onClick={() => set.mutate({ hours: 0 })}>{t("supportAccess.stop")}</button>}
          </div>
          {set.error && <p role="alert" className="mt-3 text-red-700">{errorMessage(set.error)}</p>}
          <ul className="mt-4 space-y-1">
            {state.data.log.map((l) => <li key={`${l.at}-${l.action}`}>{when(l.at)}: {t(ACTIONS[l.action])}{l.reason ? ` (${l.reason})` : ""}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}
