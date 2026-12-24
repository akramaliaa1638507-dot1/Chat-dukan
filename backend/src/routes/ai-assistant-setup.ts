import { Router } from "express";
import type { RequestHandler } from "express";
import {
  assistantSetupSchema,
  setAssistantRequestSchema,
  setToolGrantRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { SetupService } from "../modules/ai/setup/index.js";
import { HttpError } from "../problem.js";

const TOOL_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: unknown,
): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );
  return r.data;
}

/**
 * Mounted at /v1/shops/:shopId/ai/assistant-setup (phase 125, old name 39A part 4b). The shop's own set-up of its merchant assistant: switch it on or off, choose its autonomy
 * level (0, 1 or 2) and the limit of a bounded tool and grant it tools of a fixed catalog. Every route needs `ai.manage`. The person is the verified caller and the shop comes from the membership; no
 * agent id, shop id or person is read from the URL or the body; the only numbers a body may carry are the limits of a tool of the catalog (phase 131), checked by the shared schema. A tool key that is not in the catalog is a 404. The assistant has no route here.
 */
export function aiAssistantSetupRouter(
  identity: IdentityStore,
  setup: SetupService,
  limits: { shop: RequestHandler; settings: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(assistantSetupSchema.parse(await setup.get(getAuth(req).userId, getShop(req).id)));
    },
  );

  router.put(
    "/agent",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const b = parse(setAssistantRequestSchema, req.body);
      res.json(
        assistantSetupSchema.parse(
          await setup.setAssistant(getAuth(req).userId, getShop(req).id, b, req.requestId),
        ),
      );
    },
  );

  router.put(
    "/tools/:toolKey",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const key = req.params["toolKey"];
      if (typeof key !== "string" || key.length > 80 || !TOOL_KEY.test(key))
        throw new HttpError(404, "tool_not_found", "This tool cannot be granted");
      const b = parse(setToolGrantRequestSchema, req.body);
      res.json(
        assistantSetupSchema.parse(
          await setup.setToolGrant(
            getAuth(req).userId,
            getShop(req).id,
            key,
            { enabled: b.enabled, limits: b.limits },
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
