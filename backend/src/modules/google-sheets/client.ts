/** Phase 200: the two calls of connecting. The hosts are fixed, so no outgoing address comes from a person. */
export class GoogleError extends Error {
  constructor(readonly kind: "rejected" | "unavailable") {
    super(`google ${kind}`);
  }
}

export interface GoogleGrant {
  refreshToken: string | null;
  scopes: string[];
}

export interface GoogleClient {
  exchangeCode(input: { clientId: string; clientSecret: string; redirectUri: string; code: string }): Promise<GoogleGrant>;
  revoke(refreshToken: string): Promise<void>;
}

export function createGoogleClient(fetchImpl: typeof fetch = fetch): GoogleClient {
  const post = async (url: string, form: Record<string, string>): Promise<Response> => {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form).toString(),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new GoogleError("unavailable");
    }
    if (!res.ok) throw new GoogleError(res.status >= 500 || res.status === 429 ? "unavailable" : "rejected");
    return res;
  };

  return {
    async exchangeCode({ clientId, clientSecret, redirectUri, code }) {
      const res = await post("https://oauth2.googleapis.com/token", { client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code", code });
      const body = (await res.json().catch(() => null)) as { refresh_token?: unknown; scope?: unknown } | null;
      if (!body) throw new GoogleError("unavailable");
      return {
        refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null,
        scopes: typeof body.scope === "string" ? body.scope.split(" ").filter(Boolean) : [],
      };
    },
    async revoke(refreshToken) {
      await post("https://oauth2.googleapis.com/revoke", { token: refreshToken });
    },
  };
}
