import type { AuthErrorCode } from "./failure.js";

export type OAuthCallbackResult = { code: string } | { error: AuthErrorCode };

/** Reads what the provider sent back. Only a PKCE `code` is accepted; tokens in a link are never used. */
export function parseOAuthCallback(url: string): OAuthCallbackResult {
  const params = new Map<string, string>();
  for (const pair of url.split(/[?#&]/).slice(1)) {
    const at = pair.indexOf("=");
    if (at > 0) params.set(pair.slice(0, at), safeDecode(pair.slice(at + 1)));
  }
  const error = params.get("error");
  if (error) return { error: error === "access_denied" ? "oauth_cancelled" : "oauth_failed" };
  const code = params.get("code");
  return code ? { code } : { error: "oauth_failed" };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

export interface KeyValueStore {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

/**
 * Storage for the Supabase client that does only the OAuth exchange: the PKCE verifier must survive the trip to
 * Google, so it is persisted; the session copy stays in memory (the main client is the one that stores it).
 */
export function createPkceStorage(backing: () => KeyValueStore) {
  const memory = new Map<string, string>();
  const persisted = (key: string) => key.endsWith("-code-verifier");
  return {
    getItem: (key: string) => (persisted(key) ? backing().getItem(key) : (memory.get(key) ?? null)),
    setItem: (key: string, value: string) => (persisted(key) ? backing().setItem(key, value) : void memory.set(key, value)),
    removeItem: (key: string) => (persisted(key) ? backing().removeItem(key) : void memory.delete(key)),
    clearSession: () => memory.clear(),
  };
}
