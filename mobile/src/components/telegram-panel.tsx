import {
  useActiveShop,
  useConnectTelegram,
  useDisconnectTelegram,
  useTelegramConnection,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

const box = "mt-2 rounded border border-slate-200 p-4";

/** Phase 169: connect and disconnect the shop's own Telegram bot on the phone. Same rules as the web panel: the token is typed once, sent once and cleared at once. */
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

  async function onConnect() {
    const value = token.trim();
    setToken("");
    if (value.length === 0 || connect.isPending) return;
    try {
      await connect.mutateAsync({ bot_token: value });
    } catch {
      /* shown from connect.error below */
    }
  }

  if (state.isPending)
    return <Text className="mt-2 text-sm text-slate-700">{t("telegram.loading")}</Text>;
  if (state.isError)
    return (
      <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
        {errorMessage(state.error)}
      </Text>
    );
  const data = state.data;
  if (!data.configured) {
    return (
      <View className={box}>
        <Text className="text-lg font-semibold text-slate-900">{t("telegram.title")}</Text>
        <Text className="mt-2 text-sm text-slate-600">{t("telegram.notConfigured")}</Text>
      </View>
    );
  }
  const account = data.accounts[0] ?? null;

  const tokenForm = (label: string, withSteps: boolean) => (
    <View className="mt-3 gap-3">
      {withSteps && (
        <View>
          <Text className="text-sm text-slate-900">{`1. ${t("telegram.step1")}`}</Text>
          <Text className="text-sm text-slate-900">{`2. ${t("telegram.step2")}`}</Text>
          <Text className="text-sm text-slate-900">{`3. ${t("telegram.step3")}`}</Text>
        </View>
      )}
      <View>
        <Text className="text-sm text-slate-900">{t("telegram.tokenLabel")}</Text>
        <TextInput
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          value={token}
          onChangeText={setToken}
          placeholder="123456789:AA..."
          className="mt-1 rounded border border-slate-300 p-2"
          style={{ writingDirection: "ltr" }}
        />
      </View>
      <Text className="text-sm text-slate-600">{t("telegram.tokenNote")}</Text>
      {connect.isError && (
        <Text accessibilityRole="alert" className="text-sm text-red-700">
          {errorMessage(connect.error)}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: connect.isPending }}
        onPress={() => void onConnect()}
        className="self-start rounded bg-slate-900 px-3 py-2"
      >
        <Text className="text-sm text-white">
          {connect.isPending ? t("telegram.connecting") : label}
        </Text>
      </Pressable>
    </View>
  );

  const disconnectBlock = confirming ? (
    <View className="mt-4 rounded border border-red-200 p-3">
      <Text className="text-sm text-slate-900">{t("telegram.confirmDisconnect")}</Text>
      {disconnect.isError && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
          {errorMessage(disconnect.error)}
        </Text>
      )}
      <View className="mt-3 flex-row gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy: disconnect.isPending }}
          onPress={() => {
            if (!disconnect.isPending)
              disconnect.mutate(undefined, { onSettled: () => setConfirming(false) });
          }}
          className="rounded border border-red-300 px-3 py-2"
        >
          <Text className="text-sm text-red-700">
            {disconnect.isPending ? t("telegram.disconnecting") : t("telegram.confirmYes")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setConfirming(false)}
          className="rounded border border-slate-300 px-3 py-2"
        >
          <Text className="text-sm text-slate-900">{t("telegram.confirmNo")}</Text>
        </Pressable>
      </View>
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      onPress={() => setConfirming(true)}
      className="mt-4 self-start rounded border border-red-300 px-3 py-2"
    >
      <Text className="text-sm text-red-700">{t("telegram.disconnect")}</Text>
    </Pressable>
  );

  return (
    <View className={box}>
      <View className="flex-row items-center justify-between">
        <Text className="text-lg font-semibold text-slate-900">{t("telegram.title")}</Text>
        {account && (
          <Text
            className={
              account.status === "connected"
                ? "text-xs text-green-700"
                : account.status === "pending"
                  ? "text-xs text-slate-600"
                  : "text-xs text-red-700"
            }
          >
            {account.status === "connected"
              ? t("telegram.connected")
              : account.status === "pending"
                ? t("telegram.pending")
                : t("telegram.problem")}
          </Text>
        )}
      </View>
      {account === null && (
        <>
          <Text className="mt-1 text-sm text-slate-600">{t("telegram.intro")}</Text>
          {tokenForm(t("telegram.connect"), true)}
        </>
      )}
      {account !== null && account.status === "connected" && (
        <>
          <Text className="mt-3 text-sm font-medium text-slate-900">{account.bot_name ?? ""}</Text>
          {account.bot_username && (
            <Text className="text-sm text-slate-600">{`@${account.bot_username}`}</Text>
          )}
          {account.bot_username && (
            <Text className="mt-3 text-sm text-slate-900">
              {t("telegram.shareLink", { link: `https://t.me/${account.bot_username}` })}
            </Text>
          )}
          <Text className="mt-3 text-sm text-slate-600">{t("telegram.noReceipts")}</Text>
          {disconnectBlock}
        </>
      )}
      {account !== null && account.status !== "connected" && (
        <>
          <View className="mt-3 rounded bg-amber-50 p-3">
            <Text className="text-sm text-amber-900">{t("telegram.problemText")}</Text>
          </View>
          {tokenForm(t("telegram.tryAgain"), false)}
          {disconnectBlock}
        </>
      )}
    </View>
  );
}
