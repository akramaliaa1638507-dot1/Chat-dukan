import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { setWebChatRequestSchema, webChatStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { WebChatPageService } from "../modules/web-chat/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/web-chat. Reading and turning the website chat on or off both need integrations.manage. The shop comes
 * from the verified membership; a shop id in the body is refused by the strict schema. The database function behind the switch checks
 * the member, the permission, the human actor and the shop status again (migration 19).
 */
export function webChatRouter(
  identity: IdentityStore,
  pages: WebChatPageService,
  limits: { shop: RequestHandler; settings: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });

  router.get(
    "/",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(webChatStateSchema.parse(await pages.get(getAuth(req).userId, shopOf(req))));
    },
  );

  router.put(
    "/",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = setWebChatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          422,
          "validation_error",
          "Validation failed",
          undefined,
          {},
          parsed.error.issues.map((i) => ({
            path: i.path.map(String).join("."),
            message: i.message,
          })),
        );
      }
      res.json(
        webChatStateSchema.parse(
          await pages.set(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
        ),
      );
    },
  );

  return router;
}
