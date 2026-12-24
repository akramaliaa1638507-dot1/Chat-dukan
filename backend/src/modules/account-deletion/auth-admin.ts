/**
 * Phase 162: the one call to the sign-in service that account deletion needs: delete the sign-in of ONE person (Supabase Auth admin API,
 * `DELETE {SUPABASE_URL}/auth/v1/admin/users/{id}`, service-role key). Deleting the sign-in also ends every session of that person (their refresh
 * tokens go with the user); an access token that was already issued lives until it expires, but the profile is disabled by then, and the API checks
 * that on every request (`loadProfile`), so it opens nothing. A user that is already gone (404) counts as done, so the call is safe to repeat.
 * NOT verified against a real project: check the first deletion on a test project (docs/13 item 12).
 */
export interface AuthAdmin {
  /** Resolves when the sign-in no longer exists. Throws `AuthAdminError` when the service said no or could not be reached. */
  deleteUser(userId: string): Promise<void>;
}

export class AuthAdminError extends Error {
  constructor(
    readonly kind: "rejected" | "unavailable",
    readonly status: number | null,
  ) {
    super(`auth admin ${kind}${status === null ? "" : ` (${status})`}`);
    this.name = "AuthAdminError";
  }
}

export interface AuthAdminOptions {
  url: string;
  serviceKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createSupabaseAuthAdmin(opts: AuthAdminOptions): AuthAdmin {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = opts.url.replace(/\/+$/, "");
  const timeoutMs = opts.timeoutMs ?? 15_000;
  return {
    async deleteUser(userId) {
      if (!UUID.test(userId)) throw new AuthAdminError("rejected", null);
      let res: Response;
      try {
        res = await doFetch(`${base}/auth/v1/admin/users/${userId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${opts.serviceKey}`, apikey: opts.serviceKey },
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        });
      } catch {
        throw new AuthAdminError("unavailable", null);
      }
      if (res.ok || res.status === 404) return;
      // 429 and server errors are "try later"; every other 4xx is a final no (a person looks at it).
      throw new AuthAdminError(
        res.status >= 400 && res.status < 500 && res.status !== 429 ? "rejected" : "unavailable",
        res.status,
      );
    },
  };
}
