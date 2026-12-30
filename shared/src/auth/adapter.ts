import type { MfaState, TotpEnrollment } from "./mfa.js";

export interface AuthUser {
  id: string;
  email: string | null;
}

/**
 * What the apps must provide. Shared code never imports the Supabase SDK, because web and
 * mobile store sessions differently (browser storage vs Expo SecureStore).
 * Methods throw AuthFailure on error.
 */
export interface AuthAdapter {
  /** Current access token, or null when signed out or sign-in is not configured. Never throws for "not configured". */
  getAccessToken(): Promise<string | null>;
  getUser(): Promise<AuthUser | null>;
  /** Subscribe to sign-in and sign-out. Returns an unsubscribe function. */
  onChange(callback: (user: AuthUser | null) => void): () => void;
  signInWithPassword(email: string, password: string): Promise<void>;
  signUpWithPassword(email: string, password: string): Promise<{ needsEmailConfirmation: boolean }>;
  /**
   * Google account sign-in and sign-up (one action; Supabase creates the account the first time). PKCE only.
   * Web: leaves the page and returns through /auth/callback. Mobile: resolves when the session is stored.
   * This has nothing to do with the Google Sheets connection, which has its own credentials and callback.
   */
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;

  /**
   * Sends a password reset email. The app decides where the link opens (redirectTo); on both web and
   * mobile the link opens the web page /auth/reset (docs/02 section 20).
   */
  requestPasswordReset(email: string, redirectTo: string): Promise<void>;
  /** Sets a new password for the signed-in session (a reset link signs the user in first). Other sessions are signed out. */
  updatePassword(newPassword: string): Promise<void>;
  resendConfirmation(email: string): Promise<void>;

  /** Second factor (TOTP). Shared logic lives in createMfaOps; the apps only connect it to Supabase. */
  getMfaState(): Promise<MfaState>;
  startTotpEnrollment(friendlyName: string): Promise<TotpEnrollment>;
  verifyTotpEnrollment(factorId: string, code: string): Promise<void>;
  verifyTotpChallenge(factorId: string, code: string): Promise<void>;
  removeFactor(factorId: string): Promise<void>;
}
