import { shopifyOrderReason, shopifyOrderState } from "@chatdukan/shared";
import { useWooCommerceOrders } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";

/** Phase 199: the same list as on the web. */
export function WooCommerceOrderList({ shopId }: { shopId: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const list = useWooCommerceOrders(shopId);
  if (list.isPending) return <Text className="mt-4 text-sm text-slate-700">{t("woocommerce.loading")}</Text>;
  if (list.isError) return <Text accessibilityRole="alert" className="mt-4 text-sm text-red-700">{errorMessage(list.error)}</Text>;
  return (
    <View className="mt-4">
      <Text className="text-lg font-semibold text-slate-900">{t("woocommerce.ordersTitle")}</Text>
      {list.data.orders.length === 0 && <Text className="mt-2 text-sm text-slate-600">{t("woocommerce.ordersEmpty")}</Text>}
      {list.data.orders.map((o) => {
        const state = shopifyOrderState(o);
        return (
          <View key={o.order_id} className="mt-2 rounded border border-slate-200 p-3">
            <Text className="text-sm font-medium text-slate-900">{t("woocommerce.orderNumber", { number: o.order_number })}</Text>
            <Text className="mt-1 text-sm font-semibold text-slate-900">{t(`woocommerce.orderState.${state}`)}</Text>
            <Text className="mt-1 text-sm text-slate-600">{state === "notSent" ? t(`woocommerce.reason.${shopifyOrderReason(o.error_code)}`) : t(`woocommerce.orderHelp.${state}`)}</Text>
          </View>
        );
      })}
    </View>
  );
}
