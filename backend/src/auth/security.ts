import type { Request, RequestHandler } from "express";
import { HttpError } from "../problem.js";
import type { IdentityStore } from "../identity/store.js";
import { getAuth } from "./require-auth.js";
import type { AuthLevel } from "./token-verifier.js";

export type AccessDecision = "ok" | "mfa_required" | "email_not_verified";

export interface SecurityContext {
  aal: AuthLevel;
  mfaEnrolled: boolean;
  emailVerified: boolean;
}

declare module "express-serve-static-core" {
  interface Request {
    security?: SecurityContext;
  }
}

/**
 * The one rule that closes the API (docs/02 section 23):
 *  - an unconfirmed email is refused (when the setting is on);
 *  - a user who HAS a second factor needs a token that used it (aal2). A password-only token (aal1) is
 *    refused even though it is validly signed, otherwise the second factor could be skipped by simply
 *    not asking for it.
 * Pure function, so every combination is unit tested.
 */
export function decideAccess(
  input: SecurityContext & { requireVerifiedEmail: boolean },
): AccessDecision {
  if (input.requireVerifiedEmail && !input.emailVerified) return "email_not_verified";
  if (input.mfaEnrolled && input.aal !== "aal2") return "mfa_required";
  return "ok";
}

export function mfaRequiredError(): HttpError {
  return new HttpError(401, "mfa_required", "Second factor required", undefined, {
    "WWW-Authenticate": 'Bearer error="insufficient_user_authentication"',
  });
}

function emailNotVerifiedError(): HttpError {
  return new HttpError(403, "email_not_verified", "Email not verified");
}

/** After requireAuth and loadProfile. Reads the account facts from the database on every request (never cached or trusted from the client). */
export function loadSecurity(store: IdentityStore): RequestHandler {
  return async (req, _res, next) => {
    try {
      const auth = getAuth(req);
      const facts = await store.getAccountSecurity(auth.userId);
      req.security = {
        aal: auth.aal,
        mfaEnrolled: facts.mfaEnrolled,
        emailVerified: facts.emailVerified,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getSecurity(req: Request): SecurityContext {
  if (!req.security) throw new HttpError(500, "internal_error", "Internal error");
  return req.security;
}

/** Everything mounted after this is closed to sessions that fail decideAccess. */
export function enforceSecurity(requireVerifiedEmail: boolean): RequestHandler {
  return (req, _res, next) => {
    try {
      const decision = decideAccess({ ...getSecurity(req), requireVerifiedEmail });
      if (decision === "mfa_required") throw mfaRequiredError();
      if (decision === "email_not_verified") throw emailNotVerifiedError();
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * For routes that must ALWAYS be second-factor protected, even for a user who never turned it on
 * (the admin panel in phase 51 and later sensitive actions). Not used by any route yet.
 */
export function requireAal2(): RequestHandler {
  return (req, _res, next) => {
    try {
      if (getSecurity(req).aal !== "aal2") throw mfaRequiredError();
      next();
    } catch (err) {
      next(err);
    }
  };
}
