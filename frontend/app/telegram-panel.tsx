"use client";

import {
  useActiveShop,
  useConnectTelegram,
  useDisconnectTelegram,
  useTelegramConnection,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { FormEvent } from "react";

const box = "mt-6 rounded border border-slate-200 p-4 text-sm";

/**
 * Phase 169: connect and disconnect the shop's own Telegram bot (docs/14). Needs integrations.manage (the server decides again). The token is typed into a password
 * field, sent once and cleared from the screen at once, whatever the answer; no answer of the server ever contains it. One bot per shop, so only the first account is shown.
 */
export function TelegramPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useTelegramConnection(shopId);
  const connect = useConnectTelegram(shopId);
  const disconnect = useDisconnectTelegram(shopId);
  const [token, setToken] = useState("");
  const [confirming, setConfirming] = useState(false);
  if (!allowed) return null;

  async function onConnect(event: FormEvent) {
    event.preventDefault();
    const value = token.trim();
    setToken("");
    if (value.length === 0) return;
    try {
      await connect.mutateAsync({ bot_token: value });
    } catch {
      /* shown from connect.error below */
    }
  }

  if (state.isPending) return <p className={box}>{t("telegram.loading")}</p>;
  if (state.isError)
    return (
      <p role="alert" className={`${box} text-red-700`}>
        {errorMessage(state.error)}
      </p>
    );
  const data = state.data;
  if (!data.configured)
    return (
      <section className={box}>
        <p className="text-slate-600">{t("telegram.notConfigured")}</p>
      </section>
    );
  const account = data.accounts[0] ?? null;

  const tokenForm = (label: string, withSteps: boolean) => (
    <form onSubmit={onConnect} className="mt-3 flex flex-col gap-3" noValidate>
      {withSteps && (
        <ol className="list-decimal ps-5 leading-6">
          <li>{t("telegram.step1")}</li>
          <li>{t("telegram.step2")}</li>
          <li>{t("telegram.step3")}</li>
        </ol>
      )}
      <label>
        {t("telegram.tokenLabel")}
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="123456789:AA..."
          className="mt-1 block w-full rounded border border-slate-300 p-2"
          dir="ltr"
        />
      </label>
      <p className="text-slate-600">{t("telegram.tokenNote")}</p>
      {connect.isError && (
        <p role="alert" className="text-red-700">
          {errorMessage(connect.error)}
        </p>
      )}
      <button
        type="submit"
        disabled={connect.isPending}
        className="self-start rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50"
      >
        {connect.isPending ? t("telegram.connecting") : label}
      </button>
    </form>
  );

  const disconnectBlock = confirming ? (
    <div className="mt-4 rounded border border-red-200 p-3">
      <p>{t("telegram.confirmDisconnect")}</p>
      {disconnect.isError && (
        <p role="alert" className="mt-2 text-red-700">
          {errorMessage(disconnect.error)}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={disconnect.isPending}
          onClick={() => disconnect.mutate(undefined, { onSettled: () => setConfirming(false) })}
          className="rounded border border-red-300 px-3 py-1 text-red-700 disabled:opacity-50"
        >
          {disconnect.isPending ? t("telegram.disconnecting") : t("telegram.confirmYes")}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="rounded border border-slate-300 px-3 py-1"
        >
          {t("telegram.confirmNo")}
        </button>
      </div>
    </div>
  ) : (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      className="mt-4 rounded border border-red-300 px-3 py-1 text-red-700"
    >
      {t("telegram.disconnect")}
    </button>
  );

  return (
    <section className={box}>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t("telegram.title")}</h2>
        {account && (
          <span
            className={`rounded px-2 py-0.5 text-xs ${account.status === "connected" ? "bg-green-100 text-green-800" : account.status === "pending" ? "bg-slate-100 text-slate-700" : "bg-red-100 text-red-800"}`}
          >
            {account.status === "connected"
              ? t("telegram.connected")
              : account.status === "pending"
                ? t("telegram.pending")
                : t("telegram.problem")}
          </span>
        )}
      </div>
      {account === null && (
        <>
          <p className="mt-1 text-slate-600">{t("telegram.intro")}</p>
          {tokenForm(t("telegram.connect"), true)}
        </>
      )}
      {account !== null && account.status === "connected" && (
        <>
          <p className="mt-3 font-medium">{account.bot_name ?? ""}</p>
          {account.bot_username && (
            <p className="text-slate-600" dir="ltr">
              @{account.bot_username}
            </p>
          )}
          {account.bot_username && (
            <p className="mt-3" dir="ltr">
              {t("telegram.shareLink", { link: `https://t.me/${account.bot_username}` })}
            </p>
          )}
          <p className="mt-3 text-slate-600">{t("telegram.noReceipts")}</p>
          {disconnectBlock}
        </>
      )}
      {account !== null && account.status !== "connected" && (
        <>
          <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{t("telegram.problemText")}</p>
          {tokenForm(t("telegram.tryAgain"), false)}
          {disconnectBlock}
        </>
      )}
    </section>
  );
}
