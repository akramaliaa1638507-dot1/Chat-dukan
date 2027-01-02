import { AuthFailure, createMfaOps, createPkceStorage, mapAuthError, parseOAuthCallback } from "@chatdukan/shared";
import type { AuthAdapter, AuthUser } from "@chatdukan/shared";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient, User } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** Created on first use in the browser, so a missing setting never breaks the build or the pages that need no sign-in. */
function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new AuthFailure("auth_not_configured");
  // Session lives in browser storage (a known trade-off; see docs/02 section 20).
  client = createClient(url, key, { auth: { experimental: { passkey: true } } });
  return client;
}

/** The same client the sign-in uses, for the live channel (phase 20). Throws `auth_not_configured` when the settings are missing. */
export function getSupabaseClient(): SupabaseClient {
  return getSupabase();
}

const pkceStorage = createPkceStorage(() => window.localStorage);
let oauth: SupabaseClient | null = null;

/**
 * A second client used only for Google sign-in, with PKCE. The main client keeps its old flow, so password
 * reset and confirmation links (which may be opened in another browser) behave as before.
 */
function getOAuthClient(): SupabaseClient {
  if (oauth) return oauth;
  getSupabase(); // throws auth_not_configured
  oauth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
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

/** Called by /auth/callback: exchanges the code and hands the session to the main client. */
export async function completeGoogleSignIn(url: string): Promise<void> {
  const result = parseOAuthCallback(url);
  if ("error" in result) throw new AuthFailure(result.error);
  const { data, error } = await getOAuthClient().auth.exchangeCodeForSession(result.code);
  if (error) throw mapAuthError(error);
  const { access_token, refresh_token } = data.session;
  const stored = await getSupabase().auth.setSession({ access_token, refresh_token });
  pkceStorage.clearSession();
  if (stored.error) throw mapAuthError(stored.error);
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
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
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
    const { error } = await getOAuthClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback`, queryParams: { prompt: "select_account" } },
    });
    if (error) throw mapAuthError(error);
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

/** Passkey (phase 308). Supabase marks it experimental. */
export async function signInWithPasskey(): Promise<void> {
  const { error } = await getSupabase().auth.signInWithPasskey();
  if (error) throw mapAuthError(error);
}

export async function registerPasskey(): Promise<void> {
  const { error } = await getSupabase().auth.registerPasskey();
  if (error) throw mapAuthError(error);
}
