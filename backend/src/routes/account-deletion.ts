import { Router } from "express";
import type { RequestHandler } from "express";
import {
  accountDeletionCancelledSchema,
  accountDeletionCurrentSchema,
  accountDeletionRequestedSchema,
  accountDeletionShopsSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { requireAal2 } from "../auth/security.js";
import type { AccountDeletionService } from "../modules/account-deletion/index.js";

/**
 * Mounted at /v1/me/delete (phase 160, docs/13). The person is the verified caller only: no user id comes from the URL, the query or the body
 * (strict schemas refuse one). Starting a deletion needs a token that used the second factor (aal2) and the word DELETE; looking and cancelling
 * need only the sign-in (cancelling is the safe direction). The route never erases anything.
 */
export function accountDeletionRouter(
  service: AccountDeletionService,
  limits: { settings: RequestHandler },
): Router {
  const router = Router();

  router.get("/", limits.settings, async (req, res) => {
    const r = await service.current(getAuth(req).userId);
    res.json(
      accountDeletionCurrentSchema.parse({
        request:
          r === null
            ? null
            : { id: r.id, status: r.status, requested_at: r.requestedAt, due_at: r.dueAt },
      }),
    );
  });

  router.get("/shops", limits.settings, async (req, res) => {
    const shops = await service.soleOwnerShops(getAuth(req).userId);
    res.json(
      accountDeletionShopsSchema.parse({
        shops: shops.map((s) => ({
          shop_id: s.shopId,
          shop_name: s.shopName,
          candidates: s.candidates.map((c) => ({ user_id: c.userId, display_name: c.displayName })),
        })),
      }),
    );
  });

  router.post("/", limits.settings, requireAal2(), async (req, res) => {
    const r = await service.request(getAuth(req).userId, req.body);
    res.status(201).json(accountDeletionRequestedSchema.parse({ id: r.id, due_at: r.dueAt }));
  });

  router.post("/cancel", limits.settings, async (req, res) => {
    await service.cancel(getAuth(req).userId);
    res.json(accountDeletionCancelledSchema.parse({ cancelled: true }));
  });

  return router;
}
