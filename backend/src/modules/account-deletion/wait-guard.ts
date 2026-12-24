import type { RequestHandler } from "express";
import { getAuth } from "../../auth/require-auth.js";
import { HttpError } from "../../problem.js";
import type { AccountDeletionService } from "./service.js";

/**
 * Phase 162 (docs/13 D1): while a deletion request is waiting, the person can only look at their request, keep their account and sign out. Every other
 * call of the signed-in API is refused with 403 `account_deletion_pending` (the screens show the waiting screen on that code). `/me` and `/me/security`
 * are mounted before this and stay open (the app needs them to sign in); `/me/delete` stays open (keep my account).
 * One small cache (10 seconds, per person) keeps this to about one database call per person per 10 seconds; a start or a cancel through THIS server
 * clears it at once, on another server it can take up to 10 seconds. A database failure is NOT treated as "no request": it is passed on (fail closed).
 */
export interface DeletionWaitGuard {
  middleware: RequestHandler;
  invalidate(userId: string): void;
}

export function createDeletionWaitGuard(
  service: Pick<AccountDeletionService, "current">,
  opts: { ttlMs?: number; now?: () => number } = {},
): DeletionWaitGuard {
  const ttl = opts.ttlMs ?? 10_000;
  const now = opts.now ?? (() => Date.now());
  const cache = new Map<string, { pending: boolean; at: number }>();
  const open = (path: string): boolean => path === "/me/delete" || path.startsWith("/me/delete/");
  return {
    invalidate: (userId) => void cache.delete(userId),
    middleware: async (req, _res, next) => {
      try {
        if (open(req.path)) return next();
        const userId = getAuth(req).userId;
        const hit = cache.get(userId);
        let pending: boolean;
        if (hit !== undefined && now() - hit.at < ttl) {
          pending = hit.pending;
        } else {
          pending = (await service.current(userId)) !== null;
          if (cache.size > 10_000) cache.clear();
          cache.set(userId, { pending, at: now() });
        }
        if (pending)
          throw new HttpError(
            403,
            "account_deletion_pending",
            "Your account is waiting to be deleted. You can keep it or sign out.",
          );
        next();
      } catch (err) {
        next(err);
      }
    },
  };
}
