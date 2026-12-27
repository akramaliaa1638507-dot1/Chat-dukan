import { useActiveShop, useDisconnectShopify, useShopifyConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ShopifyOrderList } from "./shopify-orders";

const box = "mt-2 rounded border border-slate-200 p-4";

/** Phase 188: the Shopify store on the phone, the same states as the web panel. Connecting starts in the Shopify admin. */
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
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("shopify.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>;

  const account = state.data.configured ? (state.data.accounts[0] ?? null) : null;
  if (!account) {
    return (
      <View className={box}>
        <Text className="text-lg font-semibold text-slate-900">{t("shopify.title")}</Text>
        <Text className="mt-2 text-sm text-slate-600">{state.data.configured ? t("shopify.openFromShopify") : t("shopify.notConfigured")}</Text>
      </View>
    );
  }
  const problem =
    account.last_error === "currency_mismatch" ? t("shopify.problemCurrency") : account.last_error === "reconnect_needed" ? t("shopify.problemReconnect") : t("shopify.problemOther");

  return (
    <>
    <View className={box}>
      <Text className="text-lg font-semibold text-slate-900">{account.status === "connected" ? t("shopify.connected") : t("shopify.problem")}</Text>
      <Text className="mt-2 text-sm font-medium text-slate-900" style={{ writingDirection: "ltr" }}>{account.shop_domain ?? ""}</Text>
      {account.status === "connected" ? (
        <>
          <Text className="mt-2 text-sm text-slate-600">
            {account.last_sync_at ? t("shopify.lastUpdate", { time: new Date(account.last_sync_at).toLocaleString(i18n.language) }) : t("shopify.firstImport")}
          </Text>
          <Text className="mt-3 text-sm text-slate-900">{t("shopify.editInShopify")}</Text>
          <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{t("shopify.noSelling")}</Text></View>
        </>
      ) : (
        <>
          <Text className="mt-3 text-sm text-slate-900">{problem}</Text>
          <Text className="mt-2 text-sm text-slate-600">{t("shopify.openAgain")}</Text>
        </>
      )}
      {confirming ? (
        <View className="mt-4 rounded border border-red-200 p-3">
          <Text className="text-sm text-slate-900">{t("shopify.confirmDisconnect")}</Text>
          {disconnect.isError && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(disconnect.error)}</Text>}
          <View className="mt-3 flex-row gap-2">
            <Pressable accessibilityRole="button" accessibilityState={{ busy: disconnect.isPending }} onPress={() => { if (!disconnect.isPending) disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) }); }} className="rounded border border-red-300 px-3 py-3">
              <Text className="text-sm text-red-700">{t("shopify.confirmYes")}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setConfirming(false)} className="rounded border border-slate-300 px-3 py-3">
              <Text className="text-sm text-slate-900">{t("shopify.confirmNo")}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setConfirming(true)} className="mt-4 self-start rounded border border-red-300 px-3 py-3">
          <Text className="text-sm text-red-700">{t("shopify.disconnect")}</Text>
        </Pressable>
      )}
    </View>
    <ShopifyOrderList shopId={activeShop.id} />
    </>
  );
}
