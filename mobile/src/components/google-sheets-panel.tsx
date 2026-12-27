import { useActiveShop, useDisconnectGoogleSheets, useGoogleSheetsConnection, useStartGoogleSheets } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useEffect, useState } from "react";
import { AppState, Linking, Pressable, Text, View } from "react-native";

const box = "mt-2 rounded border border-slate-200 p-4";

/** Phase 203: Google Sheets on the phone. Google is finished in the browser, on the web callback page. */
export function GoogleSheetsPanel() {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useGoogleSheetsConnection(shopId);
  const start = useStartGoogleSheets();
  const disconnect = useDisconnectGoogleSheets(shopId);
  const [confirming, setConfirming] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const { refetch } = state;

  // Coming back from the browser: read the state again.
  useEffect(() => {
    if (shopId === null) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void refetch();
    });
    return () => sub.remove();
  }, [shopId, refetch]);

  if (!allowed) return null;
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("googleSheets.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>;

  const account = state.data.configured ? (state.data.accounts[0] ?? null) : null;

  const open = (url: string) => {
    setOpenFailed(false);
    void Linking.openURL(url).catch(() => setOpenFailed(true));
  };

  const connectButton = (label: string) => (
    <>
      <Text className="mt-3 text-sm text-slate-600">{t("googleSheets.phoneHint")}</Text>
      {start.isError && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(start.error)}</Text>}
      {openFailed && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{t("googleSheets.openFailed")}</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: start.isPending }}
        onPress={() => {
          if (!start.isPending) start.mutate(activeShop.id, { onSuccess: (r) => open(r.authorize_url) });
        }}
        className="mt-4 items-center rounded bg-slate-900 px-3 py-3"
      >
        <Text className="text-sm text-white">{start.isPending ? t("googleSheets.connecting") : label}</Text>
      </Pressable>
    </>
  );

  if (!state.data.configured || !account || account.status === "pending") {
    return (
      <View className={box}>
        <Text className="text-lg font-semibold text-slate-900">{t("googleSheets.title")}</Text>
        {state.data.configured ? (
          <>
            <Text className="mt-2 text-sm text-slate-900">{t("googleSheets.intro")}</Text>
            {connectButton(t("googleSheets.connect"))}
          </>
        ) : (
          <Text className="mt-2 text-sm text-slate-600">{t("googleSheets.notConfigured")}</Text>
        )}
      </View>
    );
  }

  const connected = account.status === "connected";
  const problem =
    account.last_error === null
      ? null
      : account.last_error === "reconnect_needed"
        ? t("googleSheets.reconnectNeeded")
        : account.last_error === "sheet_refused"
          ? t("googleSheets.sheetRefused")
          : account.last_error === "sheet_changed"
            ? t("googleSheets.sheetChanged")
            : t("googleSheets.otherProblem");
  const sheetUrl = account.sheet_url;

  return (
    <View className={box}>
      <Text className="text-lg font-semibold text-slate-900">{connected ? t("googleSheets.connected") : t("googleSheets.problem")}</Text>
      {(account.last_sync_at || connected) && (
        <Text className="mt-2 text-sm text-slate-600">
          {account.last_sync_at ? t("googleSheets.lastUpdate", { time: new Date(account.last_sync_at).toLocaleString(i18n.language) }) : t("googleSheets.firstWrite")}
        </Text>
      )}
      {problem && <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{problem}</Text></View>}
      {sheetUrl && (
        <Pressable accessibilityRole="link" onPress={() => open(sheetUrl)} className="mt-3 self-start py-2">
          <Text className="text-sm text-slate-900 underline">{t("googleSheets.openSheet")}</Text>
        </Pressable>
      )}
      <Text className="mt-3 text-sm text-slate-600">{t("googleSheets.intro")}</Text>
      {!connected && connectButton(t("googleSheets.reconnect"))}
      {connected && openFailed && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{t("googleSheets.openFailed")}</Text>}
      {confirming ? (
        <View className="mt-4 rounded border border-red-200 p-3">
          <Text className="text-sm text-slate-900">{t("googleSheets.confirmDisconnect")}</Text>
          {disconnect.isError && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(disconnect.error)}</Text>}
          <View className="mt-3 flex-row gap-2">
            <Pressable accessibilityRole="button" accessibilityState={{ busy: disconnect.isPending }} onPress={() => { if (!disconnect.isPending) disconnect.mutate(undefined, { onSuccess: () => setConfirming(false) }); }} className="rounded border border-red-300 px-3 py-3">
              <Text className="text-sm text-red-700">{t("googleSheets.confirmYes")}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setConfirming(false)} className="rounded border border-slate-300 px-3 py-3">
              <Text className="text-sm text-slate-900">{t("googleSheets.confirmNo")}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setConfirming(true)} className="mt-4 self-start rounded border border-red-300 px-3 py-3">
          <Text className="text-sm text-red-700">{t("googleSheets.disconnect")}</Text>
        </Pressable>
      )}
    </View>
  );
}
