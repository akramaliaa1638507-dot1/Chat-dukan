import { useQueryClient } from "@tanstack/react-query";
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { AuthAdapter, AuthUser } from "../auth/adapter.js";
import type { AuthFailure } from "../auth/failure.js";
import { mapAuthError } from "../auth/failure.js";
import type { MfaState, TotpEnrollment } from "../auth/mfa.js";

export type AuthStatus = "loading" | "signedOut" | "signedIn";

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  /** Set when the first session check failed (for example sign-in is not configured). */
  initError: AuthFailure | null;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<{ needsEmailConfirmation: boolean }>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
  requestPasswordReset(email: string, redirectTo: string): Promise<void>;
  updatePassword(newPassword: string): Promise<void>;
  resendConfirmation(email: string): Promise<void>;
  getMfaState(): Promise<MfaState>;
  startTotpEnrollment(friendlyName: string): Promise<TotpEnrollment>;
  verifyTotpEnrollment(factorId: string, code: string): Promise<void>;
  verifyTotpChallenge(factorId: string, code: string): Promise<void>;
  removeFactor(factorId: string): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/** Must be inside QueryClientProvider: on sign-out the whole query cache is cleared so no data survives into the next account. */
export function AuthProvider(props: { adapter: AuthAdapter; children: ReactNode }) {
  const { adapter } = props;
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [initError, setInitError] = useState<AuthFailure | null>(null);
  const lastUserId = useRef<string | null>(null);

  const apply = useCallback(
    (next: AuthUser | null) => {
      if (lastUserId.current !== (next?.id ?? null)) {
        queryClient.clear();
        lastUserId.current = next?.id ?? null;
      }
      setUser(next);
      setStatus(next ? "signedIn" : "signedOut");
    },
    [queryClient],
  );

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    adapter
      .getUser()
      .then((u) => {
        if (!cancelled) apply(u);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setInitError(mapAuthError(e));
        apply(null);
      });
    try {
      unsubscribe = adapter.onChange((u) => {
        if (!cancelled) apply(u);
      });
    } catch (e) {
      setInitError(mapAuthError(e));
    }
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [adapter, apply]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      initError,
      signIn: (email, password) => adapter.signInWithPassword(email, password),
      signUp: (email, password) => adapter.signUpWithPassword(email, password),
      signInWithGoogle: () => adapter.signInWithGoogle(),
      signOut: () => adapter.signOut(),
      requestPasswordReset: (email, redirectTo) => adapter.requestPasswordReset(email, redirectTo),
      updatePassword: (newPassword) => adapter.updatePassword(newPassword),
      resendConfirmation: (email) => adapter.resendConfirmation(email),
      getMfaState: () => adapter.getMfaState(),
      startTotpEnrollment: (friendlyName) => adapter.startTotpEnrollment(friendlyName),
      verifyTotpEnrollment: (factorId, code) => adapter.verifyTotpEnrollment(factorId, code),
      verifyTotpChallenge: (factorId, code) => adapter.verifyTotpChallenge(factorId, code),
      removeFactor: (factorId) => adapter.removeFactor(factorId),
    }),
    [adapter, status, user, initError],
  );

  return createElement(AuthContext.Provider, { value }, props.children);
}

export function useAuth(): AuthState {
  const state = useContext(AuthContext);
  if (!state) throw new Error("useAuth must be used inside AuthProvider");
  return state;
}
