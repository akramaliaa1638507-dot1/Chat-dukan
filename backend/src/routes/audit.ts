import type { RequestHandler } from "express";
import { Router } from "express";
import { auditPageSchema } from "@chatdukan/shared";
import type { AuditStore } from "../audit/store.js";
import { DEFAULT_PAGE, MAX_PAGE } from "../audit/store.js";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/audit (mergeParams so :shopId reaches requireShop). Needs the audit.read
 * permission, checked on the server. Read-only: there is no route that writes or changes audit rows.
 */
export function auditRouter(
  identity: IdentityStore,
  audit: AuditStore,
  limits: { shop: RequestHandler; auditRead: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  // Order matters: permission first, then the limits keyed by the verified shop and user.
  router.get(
    "/",
    requireShop(identity, "audit.read"),
    limits.shop,
    limits.auditRead,
    async (req, res) => {
      const limitText = req.query["limit"];
      const beforeText = req.query["before"];
      let limit = DEFAULT_PAGE;
      if (limitText !== undefined) {
        if (typeof limitText !== "string" || !/^[0-9]{1,3}$/.test(limitText))
          throw invalid("limit");
        limit = Number(limitText);
        if (limit < 1 || limit > MAX_PAGE) throw invalid("limit");
      }
      let before: string | null = null;
      if (beforeText !== undefined) {
        if (typeof beforeText !== "string" || !/^[0-9]{1,19}$/.test(beforeText))
          throw invalid("before");
        before = beforeText;
      }
      const page = await audit.listForShop(getAuth(req).userId, getShop(req).id, { limit, before });
      res.json(auditPageSchema.parse(page));
    },
  );

  return router;
}

function invalid(field: string): HttpError {
  return new HttpError(422, "validation_error", "Validation failed", undefined, {}, [
    { path: field, message: "invalid value" },
  ]);
}
