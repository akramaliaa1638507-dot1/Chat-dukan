import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  assistantMessageListSchema,
  assistantThreadListSchema,
  assistantThreadSchema,
  createAssistantThreadRequestSchema,
  listAssistantMessagesQuerySchema,
  listAssistantThreadsQuerySchema,
  sendAssistantMessageRequestSchema,
  sendAssistantMessageResultSchema,
  updateAssistantThreadRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { AssistantService } from "../modules/ai/assistant/service.js";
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
 * Mounted at /v1/shops/:shopId/ai/assistant (phase 33B-2). The threads of the merchant assistant. Every route needs ai.use. A thread is
 * PRIVATE to the person who started it: the person is the verified caller, so no user id, shop id, agent id or role is read from the URL or
 * the body, and another member (an owner of the shop too) gets 404 for a thread that is not theirs. Sending a message stores it and asks
 * the worker for a run in the same transaction; the answer is read later with GET /:threadId/messages?after_seq=<last number>.
 */
export function aiAssistantRouter(
  identity: IdentityStore,
  assistant: AssistantService,
  limits: { shop: RequestHandler; aiAssistant: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const threadId = (req: Request): string => {
    const id = req.params["threadId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "thread_not_found", "Thread not found");
    return id;
  };

  router.get(
    "/",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const query = parse(listAssistantThreadsQuerySchema, req.query);
      res.json(
        assistantThreadListSchema.parse(
          await assistant.list(getAuth(req).userId, shopOf(req), query),
        ),
      );
    },
  );

  router.post(
    "/",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const body = parse(createAssistantThreadRequestSchema, req.body);
      res
        .status(201)
        .json(
          assistantThreadSchema.parse(
            await assistant.create(getAuth(req).userId, shopOf(req), body),
          ),
        );
    },
  );

  router.get(
    "/:threadId",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = threadId(req);
      res.json(
        assistantThreadSchema.parse(await assistant.get(getAuth(req).userId, shopOf(req), id)),
      );
    },
  );

  router.patch(
    "/:threadId",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = threadId(req);
      const body = parse(updateAssistantThreadRequestSchema, req.body);
      res.json(
        assistantThreadSchema.parse(
          await assistant.update(getAuth(req).userId, shopOf(req), id, body),
        ),
      );
    },
  );

  router.delete(
    "/:threadId",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = threadId(req);
      await assistant.remove(getAuth(req).userId, shopOf(req), id);
      res.status(204).end();
    },
  );

  router.get(
    "/:threadId/messages",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = threadId(req);
      const query = parse(listAssistantMessagesQuerySchema, req.query);
      res.json(
        assistantMessageListSchema.parse(
          await assistant.messages(getAuth(req).userId, shopOf(req), id, query),
        ),
      );
    },
  );

  router.post(
    "/:threadId/messages",
    requireShop(identity, "ai.use"),
    limits.shop,
    limits.aiAssistant,
    async (req, res) => {
      const id = threadId(req);
      const body = parse(sendAssistantMessageRequestSchema, req.body);
      const result = sendAssistantMessageResultSchema.parse(
        await assistant.send(getAuth(req).userId, shopOf(req), id, body),
      );
      res.status(result.replayed ? 200 : 201).json(result);
    },
  );

  return router;
}
