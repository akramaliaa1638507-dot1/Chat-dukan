import { daysLeft, dueDateLabel } from "@chatdukan/shared";
import { useAccountDeletion, useAuth, useCancelAccountDeletion } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

/** Phase 164: while a deletion request waits, the person sees ONLY this screen on the phone (keep my account, sign out). The server enforces the same. */
export function DeletionGate({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const errorMessage = useErrorMessage();
  const { signOut } = useAuth();
  const current = useAccountDeletion();
  const keep = useCancelAccountDeletion();
  const [message, setMessage] = useState<string | null>(null);

  const shell = (node: ReactNode) => (
    <ScrollView className="flex-1 bg-white" contentContainerClassName="p-8 pt-16">
      {node}
    </ScrollView>
  );
  if (current.isPending)
    return shell(<Text className="text-sm text-slate-700">{t("accountDeletion.loading")}</Text>);
  const pending = current.data?.request ?? null;
  if (pending === null) return <>{children}</>;
  return shell(
    <View className="rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">
        {t("accountDeletion.waitingTitle")}
      </Text>
      <View className="mt-2 rounded bg-amber-50 p-3">
        <Text className="text-sm text-amber-900">
          {t("accountDeletion.waitingBody", {
            date: dueDateLabel(pending.due_at, i18n.language),
            days: daysLeft(pending.due_at, new Date()),
          })}
        </Text>
      </View>
      {message && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
          {message}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: keep.isPending }}
        onPress={() => {
          if (keep.isPending) return;
          setMessage(null);
          keep.mutate(undefined, { onError: (e) => setMessage(errorMessage(e)) });
        }}
        className="mt-4 rounded border border-blue-300 px-3 py-2"
      >
        <Text className="text-sm text-blue-700">
          {keep.isPending ? t("accountDeletion.keeping") : t("accountDeletion.keep")}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => void signOut().catch(() => undefined)}
        className="mt-2 rounded border border-slate-300 px-3 py-2"
      >
        <Text className="text-sm text-slate-900">{t("auth.signOut")}</Text>
      </Pressable>
    </View>,
  );
}
