import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  createMemoryRequestSchema,
  memoryItemSchema,
  memoryListSchema,
  updateMemoryRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { MemoryService } from "../modules/ai/memory/service.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
 * Mounted at /v1/shops/:shopId/ai/memory (phase 33B-3c). The memory of the merchant assistant: short business facts a person told it to
 * remember. Reading needs `ai.use`; adding, changing and deleting need `ai.manage`. The shop and the person come from the verified membership,
 * never from the URL or the body, and an item of another shop is a plain 404. The AI has no route here: only a person writes memory.
 */
export function aiMemoryRouter(
  identity: IdentityStore,
  memory: MemoryService,
  limits: { shop: RequestHandler; aiAssistant: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const itemId = (req: Request): string => {
    const id = req.params["itemId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "memory_not_found", "Memory item not found");
    return id;
  };

  router.get(
    "/",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      res.json(memoryListSchema.parse(await memory.list(getAuth(req).userId, shopOf(req))));
    },
  );

  router.post(
    "/",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const body = parse(createMemoryRequestSchema, req.body);
      res
        .status(201)
        .json(
          memoryItemSchema.parse(
            await memory.add(getAuth(req).userId, shopOf(req), body, req.requestId),
          ),
        );
    },
  );

  router.patch(
    "/:itemId",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = itemId(req);
      const body = parse(updateMemoryRequestSchema, req.body);
      res.json(
        memoryItemSchema.parse(
          await memory.update(getAuth(req).userId, shopOf(req), id, body, req.requestId),
        ),
      );
    },
  );

  router.delete(
    "/:itemId",
    requireShop(identity, "ai.manage"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = itemId(req);
      await memory.remove(getAuth(req).userId, shopOf(req), id, req.requestId);
      res.status(204).end();
    },
  );

  return router;
}
