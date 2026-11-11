import { Router } from "express";
import { meResponseSchema, myShopsResponseSchema, securityResponseSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { decideAccess, getSecurity } from "../auth/security.js";
import { getProfile } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";

/**
 * Identity and security status. Mounted BEFORE enforceSecurity: a session that still owes a second
 * factor or an email confirmation can read these two answers and nothing else.
 */
export function meRouter(requireVerifiedEmail: boolean): Router {
  const router = Router();

  // Identity comes from the verified token only. Profile fields come from the database.
  router.get("/me", (req, res) => {
    const auth = getAuth(req);
    const profile = getProfile(req);
    res.json(
      meResponseSchema.parse({
        user_id: auth.userId,
        email: auth.email,
        display_name: profile.displayName,
        locale: profile.locale,
      }),
    );
  });

  router.get("/me/security", (req, res) => {
    const security = getSecurity(req);
    const decision = decideAccess({ ...security, requireVerifiedEmail });
    res.json(
      securityResponseSchema.parse({
        aal: security.aal,
        mfa_enrolled: security.mfaEnrolled,
        email_verified: security.emailVerified,
        access_blocked: decision === "ok" ? null : decision,
      }),
    );
  });

  return router;
}

export function meShopsRouter(store: IdentityStore): Router {
  const router = Router();
  router.get("/me/shops", async (req, res) => {
    const shops = await store.listShops(getAuth(req).userId);
    res.json(myShopsResponseSchema.parse({ shops }));
  });
  return router;
}
