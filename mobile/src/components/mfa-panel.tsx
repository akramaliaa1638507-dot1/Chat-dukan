import { normalizeTotpCode } from "@chatdukan/shared";
import type { TotpEnrollment } from "@chatdukan/shared";
import { useMfaActions, useMfaState } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";

/** Turn two-step verification on or off. Optional for shop users (docs/03 section 2). */
export function MfaPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const state = useMfaState();
  const { start, verifyEnrollment, remove } = useMfaActions();
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);

  const factors = state.data?.factors ?? [];
  const busy = start.isPending || verifyEnrollment.isPending || remove.isPending;

  async function onStart() {
    setMessage(null);
    setNotice(null);
    try {
      setEnrollment(await start.mutateAsync(t("auth.mfa.device")));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  async function onVerify() {
    if (!enrollment) return;
    setMessage(null);
    if (normalizeTotpCode(code) === null) return setMessage(t("auth.mfa.codeRule"));
    try {
      await verifyEnrollment.mutateAsync({ factorId: enrollment.factorId, code });
      setEnrollment(null);
      setCode("");
      setNotice(t("auth.mfa.turnedOn"));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  async function onRemove(id: string) {
    if (confirmingRemove !== id) return setConfirmingRemove(id);
    setConfirmingRemove(null);
    setMessage(null);
    try {
      await remove.mutateAsync(id);
      setNotice(t("auth.mfa.removed"));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  return (
    <View className="mt-6 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">{t("auth.mfa.title")}</Text>
      <Text className="mt-1 text-sm text-slate-600">{t("auth.mfa.intro")}</Text>
      {state.isError && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
          {errorMessage(state.error)}
        </Text>
      )}
      {state.isSuccess && factors.length === 0 && (
        <Text className="mt-2 text-sm text-slate-900">{t("auth.mfa.none")}</Text>
      )}
      {factors.map((f) => (
        <View key={f.id} className="mt-2 flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-sm text-slate-900">
            {t("auth.mfa.enrolled")}: {f.friendlyName ?? f.id.slice(0, 8)}
          </Text>
          <Pressable
            onPress={() => void onRemove(f.id)}
            disabled={busy}
            accessibilityRole="button"
            className={`rounded border border-slate-300 px-2 py-1 ${busy ? "opacity-50" : ""}`}
          >
            <Text className="text-sm text-slate-900">
              {confirmingRemove === f.id ? t("auth.mfa.confirmRemove") : t("auth.mfa.remove")}
            </Text>
          </Pressable>
        </View>
      ))}
      {factors.length === 1 && (
        <Text className="mt-2 text-sm text-amber-800">{t("auth.mfa.lostDevice")}</Text>
      )}
      {!enrollment && state.isSuccess && (
        <Pressable
          onPress={() => void onStart()}
          disabled={busy}
          accessibilityRole="button"
          className={`mt-3 self-start rounded bg-slate-900 px-3 py-2 ${busy ? "opacity-50" : ""}`}
        >
          <Text className="text-sm text-white">
            {start.isPending
              ? t("auth.mfa.working")
              : factors.length === 0
                ? t("auth.mfa.setUp")
                : t("auth.mfa.addAnother")}
          </Text>
        </Pressable>
      )}
      {enrollment && (
        <View className="mt-3 gap-3">
          {/* A phone cannot scan its own screen, so: open the authenticator app directly, or type the key. */}
          <Pressable
            onPress={() => void Linking.openURL(enrollment.uri).catch(() => undefined)}
            accessibilityRole="button"
            className="self-start rounded border border-slate-900 px-3 py-2"
          >
            <Text className="text-sm text-slate-900">{t("auth.mfa.openApp")}</Text>
          </Pressable>
          <Text className="text-sm text-slate-900">{t("auth.mfa.enterKey")}</Text>
          <Text selectable className="rounded bg-slate-100 p-2 text-sm text-slate-900">
            {enrollment.secret}
          </Text>
          <View>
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
          <Pressable
            onPress={() => void onVerify()}
            disabled={busy}
            accessibilityRole="button"
            className={`rounded bg-slate-900 p-3 ${busy ? "opacity-50" : ""}`}
          >
            <Text className="text-center text-sm text-white">{t("auth.mfa.confirm")}</Text>
          </Pressable>
        </View>
      )}
      {message && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
          {message}
        </Text>
      )}
      {notice && <Text className="mt-2 text-sm text-slate-700">{notice}</Text>}
    </View>
  );
}
