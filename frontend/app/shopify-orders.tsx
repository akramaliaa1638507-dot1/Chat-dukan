"use client";

import { shopifyOrderReason, shopifyOrderState } from "@chatdukan/shared";
import { useShopifyOrders } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";

/** Phase 192: what happened to each order in Shopify. A list here, because there is no order page yet. */
export function ShopifyOrderList({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useShopifyOrders(shopId);
  if (list.isPending) return <p className="mt-4 text-sm">{t("shopify.loading")}</p>;
  if (list.isError) return <p role="alert" className="mt-4 text-sm text-red-700">{errorMessage(list.error)}</p>;
  return (
    <section className="mt-4">
      <h2 className="text-lg font-semibold">{t("shopify.ordersTitle")}</h2>
      {list.data.orders.length === 0 && <p className="mt-2 text-sm text-slate-600">{t("shopify.ordersEmpty")}</p>}
      <ul className="mt-2 space-y-2">
        {list.data.orders.map((o) => {
          const state = shopifyOrderState(o);
          return (
            <li key={o.order_id} className="rounded border border-slate-200 p-3 text-sm">
              <p className="font-medium">{t("shopify.orderNumber", { number: o.order_number })}</p>
              <p className="mt-1 font-semibold">{t(`shopify.orderState.${state}`)}</p>
              <p className="mt-1 text-slate-600">{state === "notSent" ? t(`shopify.reason.${shopifyOrderReason(o.error_code)}`) : t(`shopify.orderHelp.${state}`)}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
