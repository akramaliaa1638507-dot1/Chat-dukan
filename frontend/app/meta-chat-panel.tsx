"use client";

import { useActiveShop, useConnectMeta, useDisconnectMeta, useMetaConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";

const CHANNELS = [["messenger", "Messenger"], ["instagram", "Instagram"]] as const;

/** Phase 224: connect or disconnect Messenger and Instagram with a Page access token. */
export function MetaChatPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("integrations.manage") ? activeShop.id : null;
  const state = useMetaConnection(shopId);
  const connect = useConnectMeta();
  const disconnect = useDisconnectMeta();
  const [token, setToken] = useState("");
  if (shopId === null) return null;
  if (state.isPending) return <p className="mt-6 text-sm">{t("metaChat.loading")}</p>;
  if (state.isError) return <p role="alert" className="mt-6 text-sm text-red-700">{errorMessage(state.error)}</p>;
  const busy = connect.isPending || disconnect.isPending;
  const error = connect.error ?? disconnect.error;
  return (
    <section className="mt-6 space-y-3 text-sm">
      <p>{t("metaChat.intro")}</p>
      {!state.data.configured && <p className="rounded bg-amber-50 p-3 text-amber-900">{t("metaChat.notConfigured")}</p>}
      <label className="block">
        {t("metaChat.token")}
        <input type="password" autoComplete="off" dir="ltr" value={token} onChange={(e) => setToken(e.target.value)} className="mt-1 min-h-11 w-full rounded border border-slate-300 px-3" />
      </label>
      {error && <p role="alert" className="text-red-700">{errorMessage(error)}</p>}
      {CHANNELS.map(([channel, label]) => {
        const account = state.data.accounts.find((a) => a.channel === channel);
        return (
          <div key={channel} className="rounded border border-slate-200 p-4">
            <p className="font-semibold">{label}</p>
            <p className="mt-1">{account?.status === "connected" ? `${t("metaChat.connected")} ${account.name ?? ""}` : t("metaChat.notConnected")}</p>
            <button
              type="button"
              disabled={busy || !state.data.configured || token.trim().length < 20}
              onClick={() => connect.mutate({ shopId, body: { channel, page_access_token: token.trim() } }, { onSuccess: () => setToken("") })}
              className="mt-3 min-h-11 rounded bg-slate-900 px-3 text-white disabled:opacity-50"
            >
              {t("metaChat.connect")}
            </button>
            {account && (
              <button type="button" disabled={busy} onClick={() => disconnect.mutate({ shopId, body: { channel } })} className="ms-2 mt-3 min-h-11 rounded border border-slate-300 px-3 disabled:opacity-50">
                {t("metaChat.disconnect")}
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
