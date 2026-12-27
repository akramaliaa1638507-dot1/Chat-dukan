import { emailAddressRequestSchema } from "@chatdukan/shared";
import { useActiveShop, useCreateEmailAddress, useEmailAddress } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

const box = "mt-2 rounded border border-slate-200 p-4";

/** Phase 211: show the shop's email address, or create it once. */
export function EmailAddressPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { activeShop } = useActiveShop();
  const allowed = activeShop !== null && activeShop.permissions.includes("integrations.manage");
  const shopId = allowed && activeShop ? activeShop.id : null;
  const state = useEmailAddress(shopId);
  const create = useCreateEmailAddress();
  // Kept with the shop it was typed for, so switching shops never carries a permanent name across.
  const [draft, setDraft] = useState({ shopId, name: "", confirming: false });
  const { name, confirming } = draft.shopId === shopId ? draft : { name: "", confirming: false };
  if (shopId === null) return null;
  if (state.isPending) return <Text className="mt-2 text-sm text-slate-700">{t("emailAddress.loading")}</Text>;
  if (state.isError) return <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(state.error)}</Text>;

  const valid = emailAddressRequestSchema.safeParse({ local_part: name }).success;
  const press = () => {
    if (!valid || create.isPending) return;
    if (confirming) create.mutate({ shopId, localPart: name });
    else setDraft({ shopId, name, confirming: true });
  };

  return (
    <View className={box}>
      <Text className="text-lg font-semibold text-slate-900">{t("emailAddress.title")}</Text>
      {!state.data.available ? (
        <Text className="mt-2 text-sm text-slate-600">{t("emailAddress.notConfigured")}</Text>
      ) : state.data.address ? (
        <>
          <Text className="mt-2 text-sm text-slate-900">{t("emailAddress.yours")}</Text>
          <Text selectable className="mt-2 text-lg font-semibold text-slate-900">{state.data.address}</Text>
        </>
      ) : (
        <>
          <Text className="mt-2 text-sm text-slate-900">{t("emailAddress.label")}</Text>
          <TextInput
            accessibilityLabel={t("emailAddress.label")}
            value={name}
            maxLength={63}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(v) => {
              setDraft({ shopId, name: v.toLowerCase(), confirming: false });
              create.reset();
            }}
            className="mt-1 rounded border border-slate-300 px-3 py-3 text-slate-900"
          />
          <Text className="mt-2 text-sm text-slate-600">{t("emailAddress.rules")}</Text>
          {create.isError && <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">{errorMessage(create.error)}</Text>}
          {confirming && <View className="mt-3 rounded bg-amber-50 p-3"><Text className="text-sm text-amber-900">{t("emailAddress.permanent", { name })}</Text></View>}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !valid, busy: create.isPending }} onPress={press} className={`mt-4 items-center rounded px-3 py-3 ${valid ? "bg-slate-900" : "bg-slate-400"}`}>
            <Text className="text-sm text-white">{confirming ? t("emailAddress.confirm") : t("emailAddress.create")}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
