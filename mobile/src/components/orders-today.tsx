import { useActiveShop, useOrdersToday } from "@chatdukan/shared/hooks";
import { useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";

export function OrdersToday() {
  const { t } = useTranslation();
  const { activeShop } = useActiveShop();
  const orders = useOrdersToday(activeShop && activeShop.status !== "onboarding" && activeShop.permissions.includes("orders.read") ? activeShop.id : null);
  if (!orders.data) return null;
  return (
    <View className="flex-row justify-between gap-3 rounded-2xl border border-slate-200 p-4">
      <Text className="font-semibold text-slate-900">{t("homeToday.today", { n: orders.data.today })}</Text>
      <Text className="font-semibold text-slate-900">{t("homeToday.waiting", { n: orders.data.waiting })}</Text>
    </View>
  );
}
