import { createHmac, timingSafeEqual } from "node:crypto";

/** Phase 200, pure. Google authorization code flow for a web server app. `drive.file`: only files this app creates. */
export const GOOGLE_SHEETS_SCOPE = "https://www.googleapis.com/auth/drive.file";
const STATE_TTL_SECONDS = 600;

export interface GoogleStateClaims {
  userId: string;
  shopId: string;
}

const sign = (secret: string, body: string): Buffer => createHmac("sha256", secret).update(`google-sheets-state.${body}`).digest();

/** `state` is signed, not stored: it binds the round trip to one person and one shop, for ten minutes. */
export function signGoogleState(claims: GoogleStateClaims, secret: string, nowMs: number): string {
  const body = Buffer.from(JSON.stringify([claims.userId, claims.shopId, Math.floor(nowMs / 1000) + STATE_TTL_SECONDS])).toString("base64url");
  return `${body}.${sign(secret, body).toString("base64url")}`;
}

export function verifyGoogleState(state: string, expected: GoogleStateClaims, secret: string, nowMs: number): boolean {
  const [body, signature, extra] = state.split(".");
  if (!body || !signature || extra !== undefined) return false;
  const given = Buffer.from(signature, "base64url");
  const wanted = sign(secret, body);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return false;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return false;
  }
  if (!Array.isArray(claims)) return false;
  const [userId, shopId, expires] = claims as unknown[];
  return userId === expected.userId && shopId === expected.shopId && typeof expires === "number" && expires * 1000 > nowMs;
}

/** `offline` and `consent` so Google always answers with a refresh token. */
export function googleAuthorizeUrl(input: { clientId: string; redirectUri: string; state: string }): string {
  const q = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GOOGLE_SHEETS_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: input.state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}
