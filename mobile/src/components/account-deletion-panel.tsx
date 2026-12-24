import { buildChoices, buildRequest, normalizeTotpCode } from "@chatdukan/shared";
import type { FlowPick } from "@chatdukan/shared";
import {
  useAccountDeletion,
  useAccountDeletionShops,
  useMfaActions,
  useMfaState,
  useRequestAccountDeletion,
} from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

type Step = "closed" | "intro" | "shops" | "confirm";

const btn = "rounded border border-slate-300 px-3 py-2";

/** Phase 164: delete my account on the phone. Same three steps and the same rules as the web (shared/src/account-deletion-flow.ts). */
export function AccountDeletionPanel() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const current = useAccountDeletion();
  const [step, setStep] = useState<Step>("closed");
  const shopsQuery = useAccountDeletionShops(step !== "closed");
  const mfa = useMfaState();
  const { challenge } = useMfaActions();
  const request = useRequestAccountDeletion();
  const [picks, setPicks] = useState<Record<string, FlowPick | undefined>>({});
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  if (current.data?.request) return null;
  const shops = shopsQuery.data?.shops ?? [];
  const factorId = mfa.data?.factors[0]?.id ?? null;
  const close = () => {
    setStep("closed");
    setMessage(null);
    setCode("");
    setWord("");
  };

  if (step === "closed") {
    return (
      <View className="mt-6 rounded border border-slate-200 p-4">
        <Pressable
          accessibilityRole="button"
          onPress={() => setStep("intro")}
          className="self-start rounded border border-red-300 px-3 py-2"
        >
          <Text className="text-sm text-red-700">{t("accountDeletion.open")}</Text>
        </Pressable>
      </View>
    );
  }
  if (shopsQuery.isPending)
    return <Text className="mt-6 text-sm text-slate-700">{t("accountDeletion.loading")}</Text>;
  if (shopsQuery.isError) {
    return (
      <View className="mt-6 rounded border border-slate-200 p-4">
        <Text accessibilityRole="alert" className="text-sm text-red-700">
          {errorMessage(shopsQuery.error)}
        </Text>
        <Pressable accessibilityRole="button" onPress={close} className={`mt-3 self-start ${btn}`}>
          <Text className="text-sm text-slate-900">{t("accountDeletion.back")}</Text>
        </Pressable>
      </View>
    );
  }

  if (step === "intro") {
    return (
      <View className="mt-6 rounded border border-slate-200 p-4">
        <Text className="text-lg font-semibold text-slate-900">{t("accountDeletion.title")}</Text>
        <Text className="mt-1 text-sm text-slate-600">{t("accountDeletion.intro")}</Text>
        <Text className="mt-3 text-sm text-slate-900">{t("accountDeletion.erased")}</Text>
        <Text className="mt-2 text-sm text-slate-900">{t("accountDeletion.kept")}</Text>
        {shops.length > 0 && (
          <Text className="mt-2 text-sm text-slate-900">{t("accountDeletion.shopsNote")}</Text>
        )}
        <View className="mt-4 flex-row gap-2">
          <Pressable
            accessibilityRole="button"
            onPress={() => setStep(shops.length > 0 ? "shops" : "confirm")}
            className={btn}
          >
            <Text className="text-sm text-slate-900">{t("accountDeletion.continue")}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={close} className="px-3 py-2">
            <Text className="text-sm text-slate-600 underline">{t("accountDeletion.back")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (step === "shops") {
    const ready = buildChoices(shops, picks) !== null;
    return (
      <View className="mt-6 rounded border border-slate-200 p-4">
        <Text className="text-lg font-semibold text-slate-900">
          {t("accountDeletion.shopsTitle")}
        </Text>
        {shops.map((s) => {
          const p = picks[s.shop_id];
          const none = s.candidates.length === 0;
          return (
            <View key={s.shop_id} className="mt-3 rounded border border-slate-200 p-3">
              <Text className="text-sm font-medium text-slate-900">{s.shop_name}</Text>
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: p?.choice === "transfer", disabled: none }}
                onPress={() => {
                  if (!none)
                    setPicks({
                      ...picks,
                      [s.shop_id]: {
                        choice: "transfer",
                        newOwnerUserId: s.candidates[0]?.user_id ?? "",
                      },
                    });
                }}
                className="mt-2 py-1"
              >
                <Text className={`text-sm ${none ? "text-slate-500" : "text-slate-900"}`}>
                  {(p?.choice === "transfer" ? "(•) " : "( ) ") +
                    (none ? t("accountDeletion.noCandidate") : t("accountDeletion.shopGive"))}
                </Text>
              </Pressable>
              {p?.choice === "transfer" &&
                s.candidates.map((c) => (
                  <Pressable
                    key={c.user_id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: p.newOwnerUserId === c.user_id }}
                    onPress={() =>
                      setPicks({
                        ...picks,
                        [s.shop_id]: { choice: "transfer", newOwnerUserId: c.user_id },
                      })
                    }
                    className="ms-6 py-1"
                  >
                    <Text className="text-sm text-slate-900">
                      {(p.newOwnerUserId === c.user_id ? "(•) " : "( ) ") +
                        (c.display_name ?? c.user_id.slice(0, 8))}
                    </Text>
                  </Pressable>
                ))}
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: p?.choice === "close" }}
                onPress={() => setPicks({ ...picks, [s.shop_id]: { choice: "close" } })}
                className="mt-1 py-1"
              >
                <Text className="text-sm text-slate-900">
                  {(p?.choice === "close" ? "(•) " : "( ) ") + t("accountDeletion.shopClose")}
                </Text>
              </Pressable>
            </View>
          );
        })}
        <Text className="mt-3 text-sm text-slate-600">{t("accountDeletion.closedNote")}</Text>
        {message && (
          <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
            {message}
          </Text>
        )}
        <View className="mt-4 flex-row gap-2">
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (ready) {
                setMessage(null);
                setStep("confirm");
              } else setMessage(t("accountDeletion.pickAll"));
            }}
            className={btn}
          >
            <Text className="text-sm text-slate-900">{t("accountDeletion.continue")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStep("intro")}
            className="px-3 py-2"
          >
            <Text className="text-sm text-slate-600 underline">{t("accountDeletion.back")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  async function submit() {
    setMessage(null);
    const choices = buildChoices(shops, picks);
    if (choices === null) return setMessage(t("accountDeletion.pickAll"));
    if (factorId === null) return setMessage(t("accountDeletion.noSecondFactor"));
    if (normalizeTotpCode(code) === null) return setMessage(t("auth.mfa.codeRule"));
    const body = buildRequest(choices, word);
    if (body === null) return setMessage(t("accountDeletion.typeLabel"));
    try {
      await challenge.mutateAsync({ factorId, code });
      await request.mutateAsync(body);
      setCode("");
      setWord("");
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }
  const busy = challenge.isPending || request.isPending;
  return (
    <View className="mt-6 rounded border border-slate-200 p-4">
      <Text className="text-lg font-semibold text-slate-900">
        {t("accountDeletion.confirmTitle")}
      </Text>
      <Text className="mt-1 text-sm text-slate-600">{t("accountDeletion.confirmIntro")}</Text>
      {factorId === null ? (
        <Text accessibilityRole="alert" className="mt-3 text-sm text-red-700">
          {t("accountDeletion.noSecondFactor")}
        </Text>
      ) : (
        <View className="mt-3 gap-3">
          <View>
            <Text className="text-sm text-slate-900">{t("accountDeletion.codeLabel")}</Text>
            <TextInput
              keyboardType="number-pad"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChangeText={setCode}
              className="mt-1 rounded border border-slate-300 p-2 tracking-widest"
              style={{ writingDirection: "ltr" }}
            />
          </View>
          <View>
            <Text className="text-sm text-slate-900">{t("accountDeletion.typeLabel")}</Text>
            <TextInput
              value={word}
              onChangeText={setWord}
              placeholder="DELETE"
              autoCapitalize="characters"
              autoCorrect={false}
              className="mt-1 rounded border border-slate-300 p-2"
              style={{ writingDirection: "ltr" }}
            />
          </View>
          {message && (
            <Text accessibilityRole="alert" className="text-sm text-red-700">
              {message}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy }}
            onPress={() => {
              if (!busy) void submit();
            }}
            className="rounded border border-red-300 px-3 py-2"
          >
            <Text className="text-sm text-red-700">
              {busy ? t("accountDeletion.submitting") : t("accountDeletion.submit")}
            </Text>
          </Pressable>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => setStep(shops.length > 0 ? "shops" : "intro")}
        className="mt-3 self-start py-1"
      >
        <Text className="text-sm text-slate-600 underline">{t("accountDeletion.back")}</Text>
      </Pressable>
    </View>
  );
}
