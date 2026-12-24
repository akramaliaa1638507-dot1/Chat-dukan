import type { Request, RequestHandler } from "express";
import type { PermissionKey, ShopMembership } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { HttpError } from "../problem.js";
import type { IdentityStore, Profile } from "./store.js";

declare module "express-serve-static-core" {
  interface Request {
    profile?: Profile;
    /** Set only by requireShop, from a real membership row. */
    shop?: ShopMembership;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * After requireAuth. Makes sure a profile exists and refuses disabled accounts. A disabled user keeps a
 * valid token until it expires, so this database check on every request is what actually locks them out.
 */
export function loadProfile(store: IdentityStore): RequestHandler {
  return async (req, _res, next) => {
    try {
      const profile = await store.ensureProfile(getAuth(req).userId);
      if (profile.status !== "active") {
        throw new HttpError(403, "account_disabled", "Account is disabled");
      }
      req.profile = profile;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * For routes under /v1/shops/:shopId. The shop id in the URL is only a hint (docs/02 section 1, rule 3):
 *  - a malformed id, an unknown shop and a shop the caller does not belong to all give the same 404,
 *    so nobody can find out which shops exist;
 *  - a member without the needed permission gets 403.
 * The permission check runs on the server for every request. Hiding a screen is never enough.
 */
export function requireShop(store: IdentityStore, permission?: PermissionKey): RequestHandler {
  return async (req, _res, next) => {
    try {
      const shopId = req.params["shopId"];
      if (typeof shopId !== "string" || !UUID.test(shopId)) {
        throw new HttpError(404, "not_found", "Not found");
      }
      const membership = await store.getMembership(getAuth(req).userId, shopId);
      if (!membership) throw new HttpError(404, "not_found", "Not found");
      // Phase 163: a suspended or closed shop answers nothing to its members (they can still list their shops at /v1/me/shops and see the status).
      if (membership.status === "suspended" || membership.status === "closed")
        throw new HttpError(403, "shop_not_active", "This shop is not active");
      if (permission && !membership.permissions.includes(permission)) {
        throw new HttpError(403, "forbidden", "Missing permission");
      }
      req.shop = membership;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getShop(req: Request): ShopMembership {
  if (!req.shop) throw new HttpError(500, "internal_error", "Internal error");
  return req.shop;
}

export function getProfile(req: Request): Profile {
  if (!req.profile) throw new HttpError(500, "internal_error", "Internal error");
  return req.profile;
}
