"use client";

import { woocommerceConnectRequestSchema } from "@chatdukan/shared";
import { useActiveShop, useConnectWooCommerce, useDisconnectWooCommerce, useWooCommerceConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { FormEvent } from "react";
import { WooCommerceOrderList } from "./woocommerce-orders";

const box = "mt-6 rounded border border-slate-200 p-4 text-sm";
const input = "mt-1 min-h-11 w-full rounded border border-slate-300 px-3";
const primary = "mt-4 min-h-11 w-full rounded bg-slate-900 px-3 text-white disabled:opacity-50";

function ConnectForm({ shopId, storeUrl, submitLabel }: { shopId: string; storeUrl: string; submitLabel: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const connect = useConnectWooCommerce(shopId);
  const [url, setUrl] = useState(storeUrl);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [badKeys, setBadKeys] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = woocommerceConnectRequestSchema.safeParse({ store_url: url, consumer_key: key.trim(), consumer_secret: secret.trim() });
    setBadKeys(!parsed.success);
    if (!parsed.success) return;
    connect.mutate(parsed.data, {
      onSuccess: () => {
        setKey("");
        setSecret("");
      },
    });
  };

  return (
    <form onSubmit={submit} className="mt-3">
      <label className="block">
        {t("woocommerce.storeUrl")}
        <input className={input} dir="ltr" inputMode="url" autoComplete="off" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourstore.com" />
      </label>
      <label className="mt-3 block">
        {t("woocommerce.consumerKey")}
        <input className={input} dir="ltr" autoComplete="off" spellCheck={false} required value={key} onChange={(e) => setKey(e.target.value)} placeholder="ck_" />
      </label>
      <label className="mt-3 block">
        {t("woocommerce.consumerSecret")}
        <input type="password" className={input} dir="ltr" autoComplete="new-password" required value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="cs_" />
      </label>
      {badKeys && <p role="alert" className="mt-2 text-red-700">{t("woocommerce.keysFormat")}</p>}
      {connect.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(connect.error)}</p>}
      <button type="submit" disabled={connect.isPending} className={primary}>{connect.isPending ? t("woocommerce.connecting") : submitLabel}</button>
    </form>
  );
}

/** The three screens of the phase 198 mockup: connect, connected store, problem. */
export function WooCommercePanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useWooCommerceConnection(shopId);
  const disconnect = useDisconnectWooCommerce(shopId);
  const [confirming, setConfirming] = useState(false);
  if (!allowed) return null;
  if (state.isPending) return <p className={box}>{t("woocommerce.loading")}</p>;
  if (state.isError) return <p role="alert" className={`${box} text-red-700`}>{errorMessage(state.error)}</p>;
  if (!state.data.configured) return <p className={`${box} text-slate-600`}>{t("woocommerce.notConfigured")}</p>;
  const account = state.data.accounts[0] ?? null;

  // `pending` is a connect that did not finish: show the form again.
  if (!account || account.status === "pending") {
    return (
      <section className={box}>
        <p>{t("woocommerce.intro")}</p>
        <ConnectForm key={activeShop.id} shopId={activeShop.id} storeUrl={account?.store_url ?? ""} submitLabel={t("woocommerce.connect")} />
        <p className="mt-3 text-slate-600">{t("woocommerce.rules")}</p>
      </section>
    );
  }

  const connected = account.status === "connected";
  const problem =
    account.last_error === "currency_mismatch" ? t("woocommerce.problemCurrency") : account.last_error === "reconnect_needed" ? t("woocommerce.problemReconnect") : t("woocommerce.problemOther");

  return (
    <>
      <section className={box}>
        <h2 className="text-lg font-semibold">{connected ? t("woocommerce.connected") : t("woocommerce.problem")}</h2>
        <p className="mt-2 break-all font-medium" dir="ltr">{account.store_url ?? ""}</p>
        {connected ? (
          <>
            <p className="mt-2 text-slate-600">
              {account.last_sync_at ? t("woocommerce.lastUpdate", { time: new Date(account.last_sync_at).toLocaleString(i18n.language) }) : t("woocommerce.firstImport")}
            </p>
            {account.last_error === "webhooks_failed" && <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{t("woocommerce.webhooksFailed")}</p>}
            <p className="mt-3">{t("woocommerce.editInStore")}</p>
            <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{t("woocommerce.testFirst")}</p>
          </>
        ) : (
          <>
            <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{problem}</p>
            <ConnectForm key={account.id} shopId={activeShop.id} storeUrl={account.store_url ?? ""} submitLabel={t("woocommerce.reconnect")} />
          </>
        )}
        {confirming ? (
          <div className="mt-4 rounded border border-red-200 p-3">
            <p>{t("woocommerce.confirmDisconnect")}</p>
            {disconnect.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(disconnect.error)}</p>}
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) })} className="min-h-11 rounded border border-red-300 px-3 text-red-700 disabled:opacity-50">
                {t("woocommerce.confirmYes")}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="min-h-11 rounded border border-slate-300 px-3">{t("woocommerce.confirmNo")}</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="mt-4 min-h-11 rounded border border-red-300 px-3 text-red-700">{t("woocommerce.disconnect")}</button>
        )}
      </section>
      <WooCommerceOrderList shopId={activeShop.id} />
    </>
  );
}
