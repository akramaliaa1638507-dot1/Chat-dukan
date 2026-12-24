import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  markReadResultSchema,
  notificationAckSchema,
  notificationPreferencesSchema,
  notificationsQuerySchema,
  notificationsSchema,
  pushTokenRequestSchema,
  updateNotificationPreferencesRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { NotificationsService } from "../modules/notifications/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/notifications (phase 23-1). The list and "mark all read" need conversations.read (the only kind written so
 * far is about customer messages); each member's own switches need shop.read. The member is the verified caller: no member id is
 * ever read from the URL or the body. Bodies are strict.
 */
export function notificationsRouter(
  identity: IdentityStore,
  service: NotificationsService,
  limits: { shop: RequestHandler; settings: RequestHandler; conversations: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
    new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );

  router.get(
    "/",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const parsed = notificationsQuerySchema.safeParse(req.query);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        notificationsSchema.parse(
          await service.list(getAuth(req).userId, shopOf(req), parsed.data.limit),
        ),
      );
    },
  );

  router.post(
    "/read",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      res.json(
        markReadResultSchema.parse(await service.markAllRead(getAuth(req).userId, shopOf(req))),
      );
    },
  );

  router.get(
    "/preferences",
    requireShop(identity, "shop.read"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        notificationPreferencesSchema.parse(
          await service.preferences(getAuth(req).userId, shopOf(req)),
        ),
      );
    },
  );

  router.put(
    "/preferences",
    requireShop(identity, "shop.read"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = updateNotificationPreferencesRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        notificationPreferencesSchema.parse(
          await service.updatePreferences(getAuth(req).userId, shopOf(req), parsed.data),
        ),
      );
    },
  );

  // Phase 23-3: the phone app saves its own push token and removes it at sign-out. The member is the verified caller, as above.
  router.put(
    "/push-token",
    requireShop(identity, "shop.read"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = pushTokenRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        notificationAckSchema.parse(
          await service.registerPushToken(getAuth(req).userId, shopOf(req), parsed.data),
        ),
      );
    },
  );

  router.post(
    "/push-token/remove",
    requireShop(identity, "shop.read"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = pushTokenRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res.json(
        notificationAckSchema.parse(
          await service.removePushToken(getAuth(req).userId, shopOf(req), parsed.data),
        ),
      );
    },
  );

  return router;
}
