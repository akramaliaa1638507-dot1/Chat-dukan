import { useAccessGate, useAccountDeletion, useAuth, useResendCooldown, useSecurity } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { DeletionGate } from "./deletion-gate";
import { MfaChallenge } from "./mfa-challenge";

const centered = (node: ReactNode) => (
  <ScrollView className="flex-1 bg-white" contentContainerClassName="p-8 pt-16">
    {node}
  </ScrollView>
);

/**
 * Everything after sign-in sits behind this. The decision comes from the server (GET /v1/me/security),
 * and the screens that call the API (shops) are not even rendered until the server says "open".
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const gate = useAccessGate();
  const security = useSecurity();
  // Phase 301: asked now, beside the security question, so DeletionGate does not start a second wait after the gate opens.
  useAccountDeletion();
  const { user, signOut, resendConfirmation } = useAuth();
  const cooldown = useResendCooldown();
  const [message, setMessage] = useState<string | null>(null);

  if (gate === "loading") return centered(<Text className="text-sm text-slate-700">{t("auth.loading")}</Text>);
  if (gate === "error") {
    return centered(
      <Text accessibilityRole="alert" className="text-sm text-red-700">
        {errorMessage(security.error)}
      </Text>,
    );
  }
  if (gate === "mfa_required") return centered(<MfaChallenge />);
  if (gate === "email_not_verified") {
    return centered(
      <View className="mt-6 rounded border border-slate-200 p-4">
        <Text className="text-lg font-semibold text-slate-900">{t("auth.verifyEmailTitle")}</Text>
        <Text className="mt-1 text-sm text-slate-600">{t("auth.verifyEmailBody")}</Text>
        <Pressable
          disabled={cooldown.secondsLeft > 0 || !user?.email}
          onPress={() => {
            if (!user?.email) return;
            setMessage(null);
            resendConfirmation(user.email)
              .then(() => {
                cooldown.start();
                setMessage(t("auth.resendDone"));
              })
              .catch((e: unknown) => setMessage(errorMessage(e)));
          }}
          accessibilityRole="button"
          className={`mt-3 self-start rounded border border-slate-300 px-3 py-1 ${cooldown.secondsLeft > 0 ? "opacity-50" : ""}`}
        >
          <Text className="text-sm text-slate-900">
            {cooldown.secondsLeft > 0 ? t("auth.resendWait", { seconds: cooldown.secondsLeft }) : t("auth.resendEmail")}
          </Text>
        </Pressable>
        {message && <Text className="mt-2 text-sm text-slate-700">{message}</Text>}
        <Pressable onPress={() => void signOut().catch(() => undefined)} accessibilityRole="button" className="mt-3">
          <Text className="text-sm text-slate-600 underline">{t("auth.signOut")}</Text>
        </Pressable>
      </View>,
    );
  }
  return <DeletionGate>{children}</DeletionGate>;
}
