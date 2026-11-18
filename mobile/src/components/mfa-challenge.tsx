import { normalizeTotpCode } from "@chatdukan/shared";
import { useAuth, useMfaActions, useMfaState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

/** Asks for the 6-digit code. Shown whenever the account has a second factor that this session has not used yet. */
export function MfaChallenge() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { signOut } = useAuth();
  const state = useMfaState();
  const { challenge } = useMfaActions();
  const [code, setCode] = useState("");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const factors = state.data?.factors ?? [];
  const chosen = factorId ?? factors[0]?.id ?? null;

  async function submit() {
    setMessage(null);
    if (!chosen) return;
    if (normalizeTotpCode(code) === null) return setMessage(t("auth.mfa.codeRule"));
    try {
      await challenge.mutateAsync({ factorId: chosen, code });
      setCode("");
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  return (
    <View className="mt-6 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("auth.mfa.challengeTitle")}</Text>
      <Text className="mt-1 text-sm text-slate-600">{t("auth.mfa.challengeIntro")}</Text>
      {state.isError && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
          {errorMessage(state.error)}
        </Text>
      )}
      {factors.length > 1 && (
        <View className="mt-3 gap-2">
          <Text className="text-sm text-slate-900">{t("auth.mfa.device")}</Text>
          {factors.map((f) => (
            <Pressable
              key={f.id}
              onPress={() => setFactorId(f.id)}
              accessibilityRole="button"
              className={`rounded border p-2 ${f.id === chosen ? "border-slate-900" : "border-slate-300"}`}
            >
              <Text className="text-sm text-slate-900">{f.friendlyName ?? f.id.slice(0, 8)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View className="mt-3">
        <Text className="text-sm text-slate-900">{t("auth.mfa.codeLabel")}</Text>
        <TextInput
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={7}
          className="mt-1 rounded border border-slate-300 p-2 text-slate-900"
        />
      </View>
      {message && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
          {message}
        </Text>
      )}
      <Pressable
        onPress={() => void submit()}
        disabled={challenge.isPending || !chosen}
        accessibilityRole="button"
        className={`mt-3 rounded bg-slate-900 p-3 ${challenge.isPending || !chosen ? "opacity-50" : ""}`}
      >
        <Text className="text-center text-sm text-white">{t("auth.mfa.confirm")}</Text>
      </Pressable>
      <Pressable
        onPress={() => void signOut().catch(() => undefined)}
        accessibilityRole="button"
        className="mt-3"
      >
        <Text className="text-sm text-slate-600 underline">{t("auth.signOut")}</Text>
      </Pressable>
    </View>
  );
}
