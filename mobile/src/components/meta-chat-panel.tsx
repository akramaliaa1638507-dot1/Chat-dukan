import { useActiveShop, useConnectMeta, useDisconnectMeta, useMetaConnection } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Btn, ErrorText } from "./ui";

const CHANNELS = [["messenger", "Messenger"], ["instagram", "Instagram"]] as const;

/** Phase 225: connect or disconnect Messenger and Instagram with a Page access token. */
export function MetaChatPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const shopId = activeShop?.permissions.includes("integrations.manage") ? activeShop.id : null;
  const state = useMetaConnection(shopId);
  const connect = useConnectMeta();
  const disconnect = useDisconnectMeta();
  const [token, setToken] = useState("");
  if (shopId === null) return null;
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("metaChat.loading")}</Text>;
  if (state.isError) return <ErrorText>{errorMessage(state.error)}</ErrorText>;
  const busy = connect.isPending || disconnect.isPending;
  const error = connect.error ?? disconnect.error;

  return (
    <View className="mt-2 gap-3">
      <Text className="text-lg font-semibold text-slate-900">{t("metaChat.title")}</Text>
      <Text className="text-sm text-slate-600">{t("metaChat.intro")}</Text>
      {!state.data.configured && <Text className="text-sm text-amber-900">{t("metaChat.notConfigured")}</Text>}
      <Text className="text-sm text-slate-900">{t("metaChat.token")}</Text>
      <TextInput
        accessibilityLabel={t("metaChat.token")}
        value={token}
        onChangeText={setToken}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        className="rounded border border-slate-300 px-3 py-3 text-slate-900"
      />
      {error && <ErrorText>{errorMessage(error)}</ErrorText>}
      {CHANNELS.map(([channel, label]) => {
        const account = state.data.accounts.find((a) => a.channel === channel);
        return (
          <View key={channel} className="gap-2 rounded border border-slate-200 p-4">
            <Text className="font-semibold text-slate-900">{label}</Text>
            <Text className="text-sm text-slate-900">{account?.status === "connected" ? `${t("metaChat.connected")} ${account.name ?? ""}` : t("metaChat.notConnected")}</Text>
            {state.data.configured && token.trim().length >= 20 && (
              <Btn busy={busy} label={t("metaChat.connect")} onPress={() => connect.mutate({ shopId, body: { channel, page_access_token: token.trim() } }, { onSuccess: () => setToken("") })} />
            )}
            {account && <Btn busy={busy} label={t("metaChat.disconnect")} onPress={() => disconnect.mutate({ shopId, body: { channel } })} />}
          </View>
        );
      })}
    </View>
  );
}
