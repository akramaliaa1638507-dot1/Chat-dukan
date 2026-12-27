"use client";

import { useActiveShop, useDisconnectShopify, useShopifyConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { ShopifyOrderList } from "./shopify-orders";

const box = "mt-6 rounded border border-slate-200 p-4 text-sm";

/** Screens 2 and 3 of the phase 187 mockup: the connected store, or what went wrong. Connecting starts in Shopify, not here. */
export function ShopifyPanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useShopifyConnection(shopId);
  const disconnect = useDisconnectShopify(shopId);
  const [confirming, setConfirming] = useState(false);
  if (!allowed) return null;
  if (state.isPending) return <p className={box}>{t("shopify.loading")}</p>;
  if (state.isError) return <p role="alert" className={`${box} text-red-700`}>{errorMessage(state.error)}</p>;
  if (!state.data.configured) return <p className={`${box} text-slate-600`}>{t("shopify.notConfigured")}</p>;
  const account = state.data.accounts[0] ?? null;
  if (!account) return <p className={`${box} text-slate-600`}>{t("shopify.openFromShopify")}</p>;

  const problem =
    account.last_error === "currency_mismatch" ? t("shopify.problemCurrency") : account.last_error === "reconnect_needed" ? t("shopify.problemReconnect") : t("shopify.problemOther");

  return (
    <>
    <section className={box}>
      <h2 className="text-lg font-semibold">{account.status === "connected" ? t("shopify.connected") : t("shopify.problem")}</h2>
      <p className="mt-2 break-all font-medium" dir="ltr">{account.shop_domain ?? ""}</p>
      {account.status === "connected" ? (
        <>
          <p className="mt-2 text-slate-600">
            {account.last_sync_at ? t("shopify.lastUpdate", { time: new Date(account.last_sync_at).toLocaleString(i18n.language) }) : t("shopify.firstImport")}
          </p>
          <p className="mt-3">{t("shopify.editInShopify")}</p>
          <p className="mt-3 rounded bg-amber-50 p-3 text-amber-900">{t("shopify.noSelling")}</p>
        </>
      ) : (
        <>
          <p className="mt-3">{problem}</p>
          <p className="mt-2 text-slate-600">{t("shopify.openAgain")}</p>
        </>
      )}
      {confirming ? (
        <div className="mt-4 rounded border border-red-200 p-3">
          <p>{t("shopify.confirmDisconnect")}</p>
          {disconnect.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(disconnect.error)}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={disconnect.isPending} onClick={() => disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) })} className="min-h-11 rounded border border-red-300 px-3 text-red-700 disabled:opacity-50">
              {t("shopify.confirmYes")}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="min-h-11 rounded border border-slate-300 px-3">{t("shopify.confirmNo")}</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="mt-4 min-h-11 rounded border border-red-300 px-3 text-red-700">{t("shopify.disconnect")}</button>
      )}
    </section>
    <ShopifyOrderList shopId={activeShop.id} />
    </>
  );
}
