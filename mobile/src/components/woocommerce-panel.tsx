import { woocommerceConnectRequestSchema } from "@chatdukan/shared";
import { useActiveShop, useConnectWooCommerce, useDisconnectWooCommerce, useWooCommerceConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { WooCommerceOrderList } from "./woocommerce-orders";

const box = "mt-2 rounded border border-slate-200 p-4";
const input = "mt-1 rounded border border-slate-300 p-3 text-slate-900";
const ltr = { writingDirection: "ltr" } as const;

function ConnectForm({ shopId, storeUrl, submitLabel }: { shopId: string; storeUrl: string; submitLabel: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const connect = useConnectWooCommerce(shopId);
  const [url, setUrl] = useState(storeUrl);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [badKeys, setBadKeys] = useState(false);
  const [badUrl, setBadUrl] = useState(false);

  const submit = () => {
    if (connect.isPending) return;
    const parsed = woocommerceConnectRequestSchema.safeParse({ store_url: url, consumer_key: key.trim(), consumer_secret: secret.trim() });
    // The form on the web has `required` for the address; here the schema decides, so say which part is wrong.
    setBadKeys(!parsed.success && parsed.error.issues.some((i) => i.path[0] !== "store_url"));
    setBadUrl(!parsed.success && parsed.error.issues.some((i) => i.path[0] === "store_url"));
    if (!parsed.success) return;
    connect.mutate(parsed.data, {
      onSuccess: () => {
        setKey("");
        setSecret("");
      },
    });
  };

  return (
    <View className="mt-3 gap-3">
      <View>
        <Text className="text-sm text-slate-900">{t("woocommerce.storeUrl")}</Text>
        <TextInput accessibilityLabel={t("woocommerce.storeUrl")} keyboardType="url" autoCapitalize="none" autoCorrect={false} value={url} onChangeText={setUrl} placeholder="https://yourstore.com" className={input} style={ltr} />
      </View>
      <View>
        <Text className="text-sm text-slate-900">{t("woocommerce.consumerKey")}</Text>
        <TextInput accessibilityLabel={t("woocommerce.consumerKey")} autoCapitalize="none" autoCorrect={false} autoComplete="off" value={key} onChangeText={setKey} placeholder="ck_" className={input} style={ltr} />
      </View>
      <View>
        <Text className="text-sm text-slate-900">{t("woocommerce.consumerSecret")}</Text>
        <TextInput accessibilityLabel={t("woocommerce.consumerSecret")} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" value={secret} onChangeText={setSecret} placeholder="cs_" className={input} style={ltr} />
      </View>
      {badUrl && <Text accessibilityRole="alert" className="text-sm text-red-700">{t("errors.woocommerce_url_invalid")}</Text>}
      {badKeys && <Text accessibilityRole="alert" className="text-sm text-red-700">{t("woocommerce.keysFormat")}</Text>}
      {connect.isError && <Text accessibilityRole="alert" className="text-sm text-red-700">{errorMessage(connect.error)}</Text>}
      <Pressable accessibilityRole="button" accessibilityState={{ busy: connect.isPending }} onPress={submit} className="items-center rounded bg-slate-900 px-3 py-3">
        <Text className="text-sm text-white">{connect.isPending ? t("woocommerce.connecting") : submitLabel}</Text>
      </Pressable>
    </View>
  );
}

/** Phase 199: the WooCommerce store on the phone, the same states as the web panel. */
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
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("woocommerce.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>;

  const account = state.data.configured ? (state.data.accounts[0] ?? null) : null;
  if (!state.data.configured || !account || account.status === "pending") {
    return (
      <View className={box}>
        <Text className="text-lg font-semibold text-slate-900">{t("woocommerce.title")}</Text>
        {state.data.configured ? (
          <>
            <Text className="mt-2 text-sm text-slate-900">{t("woocommerce.intro")}</Text>
            <ConnectForm key={activeShop.id} shopId={activeShop.id} storeUrl={account?.store_url ?? ""} submitLabel={t("woocommerce.connect")} />
            <Text className="mt-3 text-sm text-slate-600">{t("woocommerce.rules")}</Text>
          </>
        ) : (
          <Text className="mt-2 text-sm text-slate-600">{t("woocommerce.notConfigured")}</Text>
        )}
      </View>
    );
  }

  const connected = account.status === "connected";
  const problem =
    account.last_error === "currency_mismatch" ? t("woocommerce.problemCurrency") : account.last_error === "reconnect_needed" ? t("woocommerce.problemReconnect") : t("woocommerce.problemOther");

  return (
    <>
      <View className={box}>
        <Text className="text-lg font-semibold text-slate-900">{connected ? t("woocommerce.connected") : t("woocommerce.problem")}</Text>
        <Text className="mt-2 text-sm font-medium text-slate-900" style={ltr}>{account.store_url ?? ""}</Text>
        {connected ? (
          <>
            <Text className="mt-2 text-sm text-slate-600">
              {account.last_sync_at ? t("woocommerce.lastUpdate", { time: new Date(account.last_sync_at).toLocaleString(i18n.language) }) : t("woocommerce.firstImport")}
            </Text>
            {account.last_error === "webhooks_failed" && <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{t("woocommerce.webhooksFailed")}</Text></View>}
            <Text className="mt-3 text-sm text-slate-900">{t("woocommerce.editInStore")}</Text>
            <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{t("woocommerce.testFirst")}</Text></View>
          </>
        ) : (
          <>
            <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{problem}</Text></View>
            <ConnectForm key={account.id} shopId={activeShop.id} storeUrl={account.store_url ?? ""} submitLabel={t("woocommerce.reconnect")} />
          </>
        )}
        {confirming ? (
          <View className="mt-4 rounded border border-red-200 p-3">
            <Text className="text-sm text-slate-900">{t("woocommerce.confirmDisconnect")}</Text>
            {disconnect.isError && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(disconnect.error)}</Text>}
            <View className="mt-3 flex-row gap-2">
              <Pressable accessibilityRole="button" accessibilityState={{ busy: disconnect.isPending }} onPress={() => { if (!disconnect.isPending) disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) }); }} className="rounded border border-red-300 px-3 py-3">
                <Text className="text-sm text-red-700">{t("woocommerce.confirmYes")}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setConfirming(false)} className="rounded border border-slate-300 px-3 py-3">
                <Text className="text-sm text-slate-900">{t("woocommerce.confirmNo")}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setConfirming(true)} className="mt-4 self-start rounded border border-red-300 px-3 py-3">
            <Text className="text-sm text-red-700">{t("woocommerce.disconnect")}</Text>
          </Pressable>
        )}
      </View>
      <WooCommerceOrderList shopId={activeShop.id} />
    </>
  );
}
