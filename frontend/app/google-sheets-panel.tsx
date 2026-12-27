"use client";

import { useActiveShop, useDisconnectGoogleSheets, useGoogleSheetsConnection, useStartGoogleSheets } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { rememberSheetsShop } from "./google-sheets/pending-shop";

const box = "mt-6 rounded border border-slate-200 p-4 text-sm";

/** Phase 202: connect, connected, problem. */
export function GoogleSheetsPanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useGoogleSheetsConnection(shopId);
  const start = useStartGoogleSheets();
  const disconnect = useDisconnectGoogleSheets(shopId);
  const [confirming, setConfirming] = useState(false);
  if (!allowed) return null;
  if (state.isPending) return <p className={box}>{t("googleSheets.loading")}</p>;
  if (state.isError) return <p role="alert" className={`${box} text-red-700`}>{errorMessage(state.error)}</p>;
  if (!state.data.configured) return <p className={`${box} text-slate-600`}>{t("googleSheets.notConfigured")}</p>;
  const account = state.data.accounts[0] ?? null;

  const connectButton = (label: string) => (
    <>
      {start.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(start.error)}</p>}
      <button
        type="button"
        disabled={start.isPending || start.isSuccess}
        onClick={() => {
          rememberSheetsShop(activeShop.id);
          start.mutate(activeShop.id, { onSuccess: (r) => window.location.assign(r.authorize_url) });
        }}
        className="mt-4 min-h-11 w-full rounded bg-slate-900 px-3 text-white disabled:opacity-50"
      >
        {start.isPending || start.isSuccess ? t("googleSheets.connecting") : label}
      </button>
    </>
  );

  if (!account || account.status === "pending") {
    return (
      <section className={box}>
        <p>{t("googleSheets.intro")}</p>
        {connectButton(t("googleSheets.connect"))}
      </section>
    );
  }

  const connected = account.status === "connected";
  const problem =
    account.last_error === null
      ? null
      : account.last_error === "reconnect_needed"
        ? t("googleSheets.reconnectNeeded")
        : account.last_error === "sheet_refused"
          ? t("googleSheets.sheetRefused")
          : account.last_error === "sheet_changed"
            ? t("googleSheets.sheetChanged")
            : t("googleSheets.otherProblem");

  return (
    <section className={box}>
      <h2 className="text-lg font-semibold">{connected ? t("googleSheets.connected") : t("googleSheets.problem")}</h2>
      <p className="mt-2 text-slate-600">
        {account.last_sync_at ? t("googleSheets.lastUpdate", { time: new Date(account.last_sync_at).toLocaleString(i18n.language) }) : connected ? t("googleSheets.firstWrite") : null}
      </p>
      {problem && <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{problem}</p>}
      {account.sheet_url && <a href={account.sheet_url} target="_blank" rel="noreferrer" className="mt-3 inline-block underline">{t("googleSheets.openSheet")}</a>}
      <p className="mt-3 text-slate-600">{t("googleSheets.intro")}</p>
      {!connected && connectButton(t("googleSheets.reconnect"))}
      {confirming ? (
        <div className="mt-4 rounded border border-red-200 p-3">
          <p>{t("googleSheets.confirmDisconnect")}</p>
          {disconnect.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(disconnect.error)}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) })} className="min-h-11 rounded border border-red-300 px-3 text-red-700 disabled:opacity-50">
              {t("googleSheets.confirmYes")}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="min-h-11 rounded border border-slate-300 px-3">{t("googleSheets.confirmNo")}</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="mt-4 min-h-11 rounded border border-red-300 px-3 text-red-700">{t("googleSheets.disconnect")}</button>
      )}
    </section>
  );
}
