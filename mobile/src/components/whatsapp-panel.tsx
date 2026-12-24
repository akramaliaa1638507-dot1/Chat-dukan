import {
  useActiveShop,
  useWhatsAppConnection,
  useWhatsAppTemplates,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Text, View } from "react-native";

/**
 * The WhatsApp numbers of the shop and their state (phase 22B). Read only: Meta's sign-up window needs a web page, so connecting or
 * changing a number is done on the web (written exception, the note says so). Reading needs integrations.manage (the server decides).
 */
export function WhatsAppPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const state = useWhatsAppConnection(allowed && activeShop ? activeShop.id : null);
  const templates = useWhatsAppTemplates(allowed && activeShop ? activeShop.id : null);
  if (!allowed) return null;

  return (
    <View className="mt-2 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("whatsapp.title")}</Text>
      {state.isPending && (
        <Text className="mt-2 text-sm text-slate-700">{t("whatsapp.loading")}</Text>
      )}
      {state.isError && (
        <Text className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>
      )}
      {state.data && (
        <>
          <Text className="mt-2 text-sm text-slate-600">{t("whatsapp.receiveOnly")}</Text>
          {state.data.accounts.length === 0 ? (
            <Text className="mt-3 text-sm font-medium text-slate-900">{t("whatsapp.none")}</Text>
          ) : (
            state.data.accounts.map((a) => (
              <View key={a.id} className="mt-3 rounded border border-slate-200 p-3">
                <Text className="text-sm font-medium text-slate-900">{a.phone ?? a.id}</Text>
                {a.name !== null && <Text className="text-sm text-slate-600">{a.name}</Text>}
                <Text
                  className={
                    a.status === "connected"
                      ? "text-sm text-green-700"
                      : a.status === "error"
                        ? "text-sm text-red-700"
                        : "text-sm text-slate-600"
                  }
                >
                  {t(`whatsapp.status.${a.status}`)}
                </Text>
              </View>
            ))
          )}
          <Text className="mt-3 text-sm text-slate-600">{t("whatsapp.mobileNote")}</Text>
          <Text className="mt-4 text-base font-semibold text-slate-900">
            {t("whatsapp.templates.title")}
          </Text>
          {templates.data && templates.data.templates.length === 0 && (
            <Text className="mt-2 text-sm text-slate-700">{t("whatsapp.templates.none")}</Text>
          )}
          {templates.data?.templates.map((tpl) => (
            <View key={tpl.id} className="mt-2 rounded border border-slate-200 p-3">
              <Text className="text-sm font-medium text-slate-900">
                {tpl.name} ({tpl.language_code})
              </Text>
              <Text
                className={
                  tpl.status === "approved"
                    ? "text-sm text-green-700"
                    : tpl.status === "pending"
                      ? "text-sm text-slate-600"
                      : "text-sm text-red-700"
                }
              >
                {t(`whatsapp.templates.status.${tpl.status}`)}
              </Text>
            </View>
          ))}
        </>
      )}
    </View>
  );
}
