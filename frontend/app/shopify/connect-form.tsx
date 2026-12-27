"use client";

import { useActiveShop, useStartShopify } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useState } from "react";
import { rememberShop } from "./pending-shop";

/** Screen 1 of the phase 187 mockup: the store comes from the signed address, the person only picks the ChatDukan shop. */
export function ShopifyConnectForm() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { shops, activeShop, isLoading, isError, error, setActiveShopId } = useActiveShop();
  const start = useStartShopify();
  const [query, setQuery] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setQuery(window.location.search.slice(1)), []);

  const mine = shops.filter((s) => s.permissions.includes("integrations.manage") && s.status !== "onboarding");
  const shopId = mine.find((s) => s.id === (chosen ?? activeShop?.id))?.id ?? mine[0]?.id ?? null;
  const store = query === null ? null : new URLSearchParams(query).get("shop");

  if (query === null || isLoading) return <p className="text-sm">{t("shopify.loading")}</p>;
  if (isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(error)}</p>;

  function connect(id: string, signed: string) {
    start.mutate(
      { shopId: id, query: signed },
      {
        onSuccess: ({ authorize_url }) => {
          rememberShop(id);
          setActiveShopId(id);
          window.location.assign(authorize_url);
        },
      },
    );
  }

  return (
    <section className="rounded border border-slate-200 p-4 text-sm">
      <h1 className="text-xl font-semibold">{t("shopify.connectTitle")}</h1>
      {!store ? (
        <p className="mt-3 text-slate-600">{t("shopify.openFromShopify")}</p>
      ) : shopId === null ? (
        <p className="mt-3 text-slate-600">{t("shopify.noShop")}</p>
      ) : (
        <>
          <p className="mt-3 break-all font-medium" dir="ltr">{store}</p>
          <label className="mt-3 block">
            {t("shopify.whichShop")}
            <select value={shopId} onChange={(e) => setChosen(e.target.value)} className="mt-1 block min-h-11 w-full rounded border border-slate-300 p-2">
              {mine.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <p className="mt-3 text-slate-600">{t("shopify.readOnly")}</p>
          {start.isError && <p role="alert" className="mt-3 text-red-700">{errorMessage(start.error)}</p>}
          <button type="button" disabled={start.isPending || start.isSuccess} onClick={() => connect(shopId, query)} className="mt-4 min-h-11 rounded bg-slate-900 px-4 text-white disabled:opacity-50">
            {start.isPending || start.isSuccess ? t("shopify.connecting") : t("shopify.connect")}
          </button>
        </>
      )}
    </section>
  );
}
