import type { Request, RequestHandler, Response } from "express";
import { HttpError } from "../problem.js";
import type { Decision, Policy, RateLimiter } from "./limiter.js";
import { ipKey, shopKey, userKey } from "./keys.js";
import { DEFAULT_POLICIES } from "./policy.js";
import type { Policies } from "./policy.js";

function tooMany(d: Decision): HttpError {
  return new HttpError(429, "rate_limited", "Too many requests", undefined, {
    "Retry-After": String(d.retryAfterSec),
    "RateLimit-Limit": String(d.limit),
    "RateLimit-Remaining": "0",
    "RateLimit-Reset": String(d.retryAfterSec),
  });
}

/** Several limits can apply to one request: the response shows the one with the least left. */
function setHeaders(res: Response, d: Decision, now: number): void {
  const previous = res.locals["rlRemaining"] as number | undefined;
  if (previous !== undefined && previous <= d.remaining) return;
  res.locals["rlRemaining"] = d.remaining;
  res.setHeader("RateLimit-Limit", String(d.limit));
  res.setHeader("RateLimit-Remaining", String(d.remaining));
  res.setHeader("RateLimit-Reset", String(Math.max(0, Math.ceil((d.resetAt - now) / 1000))));
}

/**
 * Counts every request under `policy` for the key `keyOf` returns. A null key means "this limit does not
 * apply here" (for example no signed-in user yet): the request passes this limiter.
 */
export function limitBy(
  limiter: RateLimiter,
  policy: Policy,
  keyOf: (req: Request) => string | null,
  now: () => number = Date.now,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const key = keyOf(req);
      if (key === null) {
        next();
        return;
      }
      const d = await limiter.check(policy, key);
      setHeaders(res, d, now());
      next(d.allowed ? undefined : tooMany(d));
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Guard against refused tokens. MUST be mounted directly before requireAuth. When this client already caused too many refused tokens, the
 * request is only MARKED (res.locals.authBlocked): requireAuth still verifies it, lets a valid token through and answers 429 instead of 401
 * to anything else. So one bad client cannot lock out signed-in people behind the same carrier IP (phase 269). Verification work stays
 * bounded by the per-IP limit. A refused token is counted when its response ends (res.locals.authFailed, set by requireAuth). A
 * second-factor or email refusal is NOT a token failure and is never counted.
 */
export function limitAuthFailures(limiter: RateLimiter, policy: Policy): RequestHandler {
  return async (req, res, next) => {
    try {
      const key = ipKey(req);
      const d = await limiter.peek(policy, key);
      if (!d.allowed) {
        res.locals["authBlocked"] = tooMany(d);
        next();
        return;
      }
      res.on("finish", () => {
        if (res.locals["authFailed"] === true) void limiter.check(policy, key);
      });
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Like limitAuthFailures, for any "refused" signal: refuses early when this client already caused too many refusals, and counts a new
 * one when the response ends with `res.locals[flag] === true`. Requests that were accepted are never counted.
 */
export function limitRejections(limiter: RateLimiter, policy: Policy, flag: string, keyOf: (req: Request) => string | null): RequestHandler {
  return async (req, res, next) => {
    try {
      const key = keyOf(req);
      if (key === null) {
        next();
        return;
      }
      const d = await limiter.peek(policy, key);
      if (!d.allowed) {
        next(tooMany(d));
        return;
      }
      res.on("finish", () => {
        if (res.locals[flag] === true) void limiter.check(policy, key);
      });
      next();
    } catch (err) {
      next(err);
    }
  };
}

export interface RateLimitHandlers {
  ip: RequestHandler;
  authFailures: RequestHandler;
  user: RequestHandler;
  /** Mount AFTER requireShop. */
  shop: RequestHandler;
  createShop: RequestHandler;
  auditRead: RequestHandler;
  privacy: RequestHandler;
  onboarding: RequestHandler;
  settings: RequestHandler;
  catalog: RequestHandler;
  catalogImport: RequestHandler;
  /** Public pages: counted per IP, no sign-in involved. */
  publicCatalog: RequestHandler;
  /** Website chat widget (phase 21): opening and polling, and sending. Per IP, no sign-in. */
  publicWebChat: RequestHandler;
  publicWebChatSend: RequestHandler;
  /** Webhooks: an overload backstop per sender address, and a budget for refused requests. Neither is the global per-IP limit. */
  webhook: RequestHandler;
  webhookFailures: RequestHandler;
  privacyRequest: RequestHandler;
  /** Inbox screens and customer records (members). */
  conversations: RequestHandler;
  customers: RequestHandler;
  /** The merchant assistant threads (phase 33B-2), per person. */
  aiAssistant: RequestHandler;
}

const pass: RequestHandler = (_req, _res, next) => next();

export function createRateLimitHandlers(
  limiter: RateLimiter,
  enabled: boolean,
  policies: Policies = DEFAULT_POLICIES,
): RateLimitHandlers {
  if (!enabled) return { ip: pass, authFailures: pass, user: pass, shop: pass, createShop: pass, auditRead: pass, privacy: pass, onboarding: pass, settings: pass, catalog: pass, catalogImport: pass, publicCatalog: pass, publicWebChat: pass, publicWebChatSend: pass, webhook: pass, webhookFailures: pass, privacyRequest: pass, conversations: pass, customers: pass, aiAssistant: pass };
  return {
    ip: limitBy(limiter, policies.ip, ipKey),
    authFailures: limitAuthFailures(limiter, policies.authFailures),
    user: limitBy(limiter, policies.user, userKey),
    shop: limitBy(limiter, policies.shop, shopKey),
    createShop: limitBy(limiter, policies.createShop, userKey),
    auditRead: limitBy(limiter, policies.auditRead, userKey),
    privacy: limitBy(limiter, policies.privacy, userKey),
    onboarding: limitBy(limiter, policies.onboarding, userKey),
    settings: limitBy(limiter, policies.settings, userKey),
    catalog: limitBy(limiter, policies.catalog, userKey),
    catalogImport: limitBy(limiter, policies.catalogImport, userKey),
    publicCatalog: limitBy(limiter, policies.publicCatalog, ipKey),
    publicWebChat: limitBy(limiter, policies.publicWebChat, ipKey),
    publicWebChatSend: limitBy(limiter, policies.publicWebChatSend, ipKey),
    webhook: limitBy(limiter, policies.webhook, ipKey),
    webhookFailures: limitRejections(limiter, policies.webhookFailures, "webhookRejected", ipKey),
    privacyRequest: limitBy(limiter, policies.privacyRequest, userKey),
    conversations: limitBy(limiter, policies.conversations, userKey),
    customers: limitBy(limiter, policies.customers, userKey),
    aiAssistant: limitBy(limiter, policies.aiAssistant, userKey),
  };
}
