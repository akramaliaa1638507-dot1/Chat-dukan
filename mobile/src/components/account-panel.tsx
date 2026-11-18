import { useAuth, useMe } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { Pressable, Text, View } from "react-native";

export function AccountPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { user, signOut } = useAuth();
  const me = useMe();

  return (
    <View className="mt-6 rounded border border-slate-200 p-4">
      <Text className="text-sm text-slate-900">
        {t("auth.signedInAs", { email: user?.email ?? "" })}
      </Text>
      <Text className="mt-1 text-sm text-slate-600">
        {me.isPending && t("auth.loading")}
        {me.isError && errorMessage(me.error)}
        {me.isSuccess && t("auth.serverOk")}
      </Text>
      <Pressable
        onPress={() => void signOut().catch(() => undefined)}
        accessibilityRole="button"
        className="mt-3 self-start rounded border border-slate-300 px-3 py-1"
      >
        <Text className="text-sm text-slate-900">{t("auth.signOut")}</Text>
      </Pressable>
    </View>
  );
}
