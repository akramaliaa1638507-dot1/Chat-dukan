import { AuthFailure, checkCredentials } from "@chatdukan/shared";
import { useAuth, useResendCooldown } from "@chatdukan/shared/hooks";
import { useErrorMessage, useTranslation } from "@chatdukan/shared/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

type Mode = "signIn" | "signUp" | "forgot";

/** Errors that say nothing about whether an account exists, so they may be shown on the reset form. */
const SHOWN_ON_RESET: readonly string[] = ["rate_limited", "network_error", "auth_not_configured"];

export function AuthForm() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const { signIn, signInWithGoogle, signUp, requestPasswordReset, resendConfirmation, initError } = useAuth();
  const [mode, setMode] = useState<Mode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cooldown = useResendCooldown();

  function switchMode(next: Mode) {
    setMode(next);
    setMessage(null);
    setNotice(null);
    setUnconfirmedEmail(null);
  }

  async function submit() {
    setMessage(null);
    setNotice(null);
    if (mode === "forgot") {
      if (checkCredentials({ email, password: "12345678" }) === "email") return setMessage(t("auth.invalidEmail"));
      setBusy(true);
      try {
        // The reset link opens the website; the new password is set there (docs/02 section 23).
        const web = process.env.EXPO_PUBLIC_WEB_URL;
        if (!web) throw new AuthFailure("auth_not_configured");
        await requestPasswordReset(email.trim(), `${web.replace(/\/+$/, "")}/auth/reset`);
        setNotice(`${t("auth.resetSent")} ${t("auth.resetOnWebNote")}`);
      } catch (e) {
        // The same answer for "no such account" and "mail sent", so nobody can probe which emails exist.
        if (e instanceof AuthFailure && SHOWN_ON_RESET.includes(e.code)) setMessage(errorMessage(e));
        else setNotice(`${t("auth.resetSent")} ${t("auth.resetOnWebNote")}`);
      } finally {
        setBusy(false);
      }
      return;
    }
    const bad = checkCredentials({ email, password });
    if (bad === "email") return setMessage(t("auth.invalidEmail"));
    if (bad === "password") return setMessage(t("auth.passwordRule"));
    setBusy(true);
    try {
      if (mode === "signIn") {
        await signIn(email.trim(), password);
      } else {
        const result = await signUp(email.trim(), password);
        if (result.needsEmailConfirmation) {
          setNotice(t("auth.checkEmail"));
          setUnconfirmedEmail(email.trim());
          cooldown.start();
        }
      }
    } catch (e) {
      setMessage(errorMessage(e));
      if (e instanceof AuthFailure && e.code === "email_not_confirmed") setUnconfirmedEmail(email.trim());
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setMessage(null);
    setNotice(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!unconfirmedEmail || cooldown.secondsLeft > 0) return;
    setMessage(null);
    setBusy(true);
    try {
      await resendConfirmation(unconfirmedEmail);
      cooldown.start();
      setNotice(t("auth.resendDone"));
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const shown = message ?? (initError ? errorMessage(initError) : null);

  return (
    <View className="mt-6 gap-3">
      {mode === "forgot" && <Text className="text-lg font-semibold text-slate-900">{t("auth.forgotTitle")}</Text>}
      <View>
        <Text className="text-sm text-slate-900">{t("auth.email")}</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          className="mt-1 rounded border border-slate-300 p-2 text-slate-900"
        />
      </View>
      {mode !== "forgot" && (
        <View>
          <Text className="text-sm text-slate-900">{t("auth.password")}</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            textContentType={mode === "signIn" ? "password" : "newPassword"}
            autoComplete={mode === "signIn" ? "current-password" : "new-password"}
            className="mt-1 rounded border border-slate-300 p-2 text-slate-900"
          />
        </View>
      )}
      {shown && (
        <Text accessibilityRole="alert" className="text-sm text-red-700">
          {shown}
        </Text>
      )}
      {notice && <Text className="text-sm text-slate-700">{notice}</Text>}
      <Pressable
        onPress={() => void submit()}
        disabled={busy}
        accessibilityRole="button"
        className={`rounded bg-slate-900 p-3 ${busy ? "opacity-50" : ""}`}
      >
        <Text className="text-center text-sm text-white">
          {mode === "signIn" ? t("auth.signIn") : mode === "signUp" ? t("auth.signUp") : t("auth.sendResetLink")}
        </Text>
      </Pressable>
      {mode !== "forgot" && (
        <>
          <Text className="text-center text-xs text-slate-500">{t("auth.or")}</Text>
          <Pressable
            onPress={() => void google()}
            disabled={busy}
            accessibilityRole="button"
            className={`rounded border border-slate-300 bg-white p-3 ${busy ? "opacity-50" : ""}`}
          >
            <Text className="text-center text-sm font-medium text-slate-900">{t("auth.continueWithGoogle")}</Text>
          </Pressable>
        </>
      )}
      {unconfirmedEmail && mode !== "forgot" && (
        <Pressable
          onPress={() => void resend()}
          disabled={busy || cooldown.secondsLeft > 0}
          accessibilityRole="button"
        >
          <Text className={`text-sm text-slate-700 underline ${cooldown.secondsLeft > 0 ? "opacity-60" : ""}`}>
            {cooldown.secondsLeft > 0 ? t("auth.resendWait", { seconds: cooldown.secondsLeft }) : t("auth.resendEmail")}
          </Text>
        </Pressable>
      )}
      {mode === "signIn" && (
        <Pressable onPress={() => switchMode("forgot")} accessibilityRole="button">
          <Text className="text-sm text-slate-600 underline">{t("auth.forgotPassword")}</Text>
        </Pressable>
      )}
      {mode === "forgot" ? (
        <Pressable onPress={() => switchMode("signIn")} accessibilityRole="button">
          <Text className="text-sm text-slate-600 underline">{t("auth.backToSignIn")}</Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => switchMode(mode === "signIn" ? "signUp" : "signIn")} accessibilityRole="button">
          <Text className="text-sm text-slate-600 underline">
            {mode === "signIn" ? t("auth.switchToSignUp") : t("auth.switchToSignIn")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
