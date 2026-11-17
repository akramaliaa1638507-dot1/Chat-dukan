import { jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";

export type AuthLevel = "aal1" | "aal2";

export interface VerifiedToken {
  userId: string;
  email: string | null;
  /** Authenticator assurance level from the signed token. Anything but exactly "aal2" counts as aal1. */
  aal: AuthLevel;
}

/** Throws when the token is not acceptable. Callers must not reveal why. */
export type TokenVerifier = (token: string) => Promise<VerifiedToken>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Verifies a Supabase access token against the project's public keys (JWKS).
 * Only asymmetric algorithms are accepted, so a token signed with a shared secret
 * (or "alg: none") is refused. Issuer, audience, expiry, role and subject are all required.
 */
export function createJwksVerifier(options: {
  getKey: JWTVerifyGetKey;
  issuer: string;
}): TokenVerifier {
  return async (token) => {
    const { payload } = await jwtVerify(token, options.getKey, {
      issuer: options.issuer,
      audience: "authenticated",
      algorithms: ["ES256", "RS256"],
      requiredClaims: ["exp", "sub"],
    });
    if (payload["role"] !== "authenticated") throw new Error("unexpected role");
    const sub = payload.sub;
    if (!sub || !UUID_RE.test(sub)) throw new Error("bad subject");
    const email = typeof payload["email"] === "string" ? payload["email"] : null;
    const aal: AuthLevel = payload["aal"] === "aal2" ? "aal2" : "aal1";
    return { userId: sub, email, aal };
  };
}

/** Used when no Supabase URL is configured: nobody can sign in (fail closed). */
export const rejectAllVerifier: TokenVerifier = () =>
  Promise.reject(new Error("auth not configured"));
