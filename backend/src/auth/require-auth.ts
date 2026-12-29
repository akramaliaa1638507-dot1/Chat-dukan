import type { Request, RequestHandler } from "express";
import type { Logger } from "pino";
import { HttpError } from "../problem.js";
import type { AuthLevel, TokenVerifier } from "./token-verifier.js";

export interface AuthContext {
  userId: string;
  email: string | null;
  aal: AuthLevel;
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthContext;
  }
}

function unauthorized(): HttpError {
  return new HttpError(401, "unauthorized", "Authentication required", undefined, {
    "WWW-Authenticate": "Bearer",
  });
}

/**
 * Identity comes ONLY from a verified token. Headers such as X-User-Id are never read.
 * Every failure gives the same 401 so callers cannot tell why a token was refused.
 */
export function requireAuth(verify: TokenVerifier, logger: Logger): RequestHandler {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    const match = header ? /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/.exec(header) : null;
    const token = match?.[1];
    // Set by the auth failure limiter (ratelimit/middleware.ts) when this client is over its limit: a refusal is then a 429.
    const refusal = () => (res.locals["authBlocked"] as HttpError | undefined) ?? unauthorized();
    if (!token) {
      res.locals["authFailed"] = true; // counted by the auth failure limiter
      next(refusal());
      return;
    }
    try {
      const verified = await verify(token);
      req.auth = { userId: verified.userId, email: verified.email, aal: verified.aal };
      next();
    } catch (err) {
      const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "invalid";
      logger.debug({ reason: code, request_id: req.requestId }, "token rejected");
      res.locals["authFailed"] = true;
      next(refusal());
    }
  };
}

export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
