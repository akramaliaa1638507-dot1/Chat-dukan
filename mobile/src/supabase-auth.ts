import "react-native-url-polyfill/auto";
import "./pkce-crypto";

import { AuthFailure, createMfaOps, createPkceStorage, mapAuthError, parseOAuthCallback } from "@chatdukan/shared";
import type { AuthAdapter, AuthUser } from "@chatdukan/shared";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { AppState } from "react-native";

// SecureStore values are limited to about 2 KB and a Supabase session is larger,
// so each value is split into chunks. Keys may only contain letters, digits, ".", "-", "_".
const CHUNK_SIZE = 1500;

const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const count = await SecureStore.getItemAsync(`${key}.n`);
    if (count === null) return null;
    let value = "";
    for (let i = 0; i < Number(count); i++) {
      const part = await SecureStore.getItemAsync(`${key}.${i}`);
      if (part === null) return null;
      value += part;
    }
    return value;
  },
  async setItem(key: string, value: string): Promise<void> {
    await secureStorage.removeItem(key);
    const parts: string[] = [];
    for (let i = 0; i < value.length; i += CHUNK_SIZE) parts.push(value.slice(i, i + CHUNK_SIZE));
    for (let i = 0; i < parts.length; i++) await SecureStore.setItemAsync(`${key}.${i}`, parts[i] ?? "");
    await SecureStore.setItemAsync(`${key}.n`, String(parts.length));
  },
  async removeItem(key: string): Promise<void> {
    const count = await SecureStore.getItemAsync(`${key}.n`);
    if (count !== null) {
      for (let i = 0; i < Number(count); i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
    }
    await SecureStore.deleteItemAsync(`${key}.n`);
  },
};

let client: SupabaseClient | null = null;

function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new AuthFailure("auth_not_configured");
  client = createClient(url, key, {
    auth: {
      storage: secureStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  // Refresh tokens only while the app is open.
  const sb = client;
  AppState.addEventListener("change", (state) => {
    if (state === "active") void sb.auth.startAutoRefresh();
    else void sb.auth.stopAutoRefresh();
  });
  return client;
}

/** The same client the sign-in uses, for the live channel (phase 20). Throws `auth_not_configured` when the settings are missing. */
export function getSupabaseClient(): SupabaseClient {
  return getSupabase();
}

const pkceStorage = createPkceStorage(() => secureStorage);
let oauth: SupabaseClient | null = null;

/** Used only for Google sign-in (PKCE). The main client keeps its old flow for password reset links. */
function getOAuthClient(): SupabaseClient {
  if (oauth) return oauth;
  getSupabase(); // throws auth_not_configured
  oauth = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: {
      flowType: "pkce",
      storageKey: "cd-oauth",
      storage: pkceStorage,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return oauth;
}

function toUser(user: User | null | undefined): AuthUser | null {
  return user ? { id: user.id, email: user.email ?? null } : null;
}

/** Connects the shared second-factor logic to the real Supabase client. Supabase does the checking. */
const mfa = createMfaOps({
  listFactors: () => getSupabase().auth.mfa.listFactors(),
  getAuthenticatorAssuranceLevel: () => getSupabase().auth.mfa.getAuthenticatorAssuranceLevel(),
  enroll: (friendlyName) => getSupabase().auth.mfa.enroll({ factorType: "totp", friendlyName }),
  challengeAndVerify: (factorId, code) => getSupabase().auth.mfa.challengeAndVerify({ factorId, code }),
  unenroll: (factorId) => getSupabase().auth.mfa.unenroll({ factorId }),
});

export const supabaseAuthAdapter: AuthAdapter = {
  async getAccessToken() {
    if (!process.env.EXPO_PUBLIC_SUPABASE_URL || !process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? null;
  },
  async getUser() {
    const { data, error } = await getSupabase().auth.getSession();
    if (error) throw mapAuthError(error);
    return toUser(data.session?.user);
  },
  onChange(callback) {
    const { data } = getSupabase().auth.onAuthStateChange((_event, session) => {
      callback(toUser(session?.user));
    });
    return () => data.subscription.unsubscribe();
  },
  async signInWithPassword(email, password) {
    const { error } = await getSupabase().auth.signInWithPassword({ email, password });
    if (error) throw mapAuthError(error);
  },
  async signUpWithPassword(email, password) {
    const { data, error } = await getSupabase().auth.signUp({ email, password });
    if (error) throw mapAuthError(error);
    return { needsEmailConfirmation: data.session === null };
  },
  async signInWithGoogle() {
    const redirectTo = Linking.createURL("auth/callback");
    const { data, error } = await getOAuthClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    if (error) throw mapAuthError(error);
    // The system browser, never a WebView: the app cannot see what is typed at Google.
    const answer = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (answer.type !== "success") throw new AuthFailure("oauth_cancelled");
    const result = parseOAuthCallback(answer.url);
    if ("error" in result) throw new AuthFailure(result.error);
    const exchanged = await getOAuthClient().auth.exchangeCodeForSession(result.code);
    if (exchanged.error) throw mapAuthError(exchanged.error);
    const { access_token, refresh_token } = exchanged.data.session;
    const stored = await getSupabase().auth.setSession({ access_token, refresh_token });
    pkceStorage.clearSession();
    if (stored.error) throw mapAuthError(stored.error);
  },
  async signOut() {
    const { error } = await getSupabase().auth.signOut();
    if (error) throw mapAuthError(error);
  },
  async requestPasswordReset(email, redirectTo) {
    const { error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw mapAuthError(error);
  },
  async updatePassword(newPassword) {
    const { error } = await getSupabase().auth.updateUser({ password: newPassword });
    if (error) throw mapAuthError(error);
    // A changed password should end every other session (a stolen session must not survive the reset).
    await getSupabase().auth.signOut({ scope: "others" });
  },
  async resendConfirmation(email) {
    const { error } = await getSupabase().auth.resend({ type: "signup", email });
    if (error) throw mapAuthError(error);
  },
  getMfaState: () => mfa.getMfaState(),
  startTotpEnrollment: (friendlyName) => mfa.startTotpEnrollment(friendlyName),
  verifyTotpEnrollment: (factorId, code) => mfa.verifyTotpEnrollment(factorId, code),
  verifyTotpChallenge: (factorId, code) => mfa.verifyTotpChallenge(factorId, code),
  removeFactor: (factorId) => mfa.removeFactor(factorId),
};
