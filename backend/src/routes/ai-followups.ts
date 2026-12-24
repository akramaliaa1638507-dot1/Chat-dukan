import { Router } from "express";
import type { RequestHandler } from "express";
import {
  followupDoneResponseSchema,
  listFollowupsQuerySchema,
  listFollowupsResponseSchema,
  markFollowupDoneRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { FollowupsService, TaskRow } from "../modules/ai/followups/index.js";
import { HttpError } from "../problem.js";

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
const view = (t: TaskRow) => ({
  id: t.id,
  conversation_id: t.conversationId,
  title: t.title,
  due_at: t.dueAt,
  status: t.status,
  done_at: t.doneAt,
  created_at: t.createdAt,
});

/**
 * Mounted at /v1/shops/:shopId/ai/followups (phase 143, old name 39B part 13). The follow-up tasks the merchant assistant set on ONE conversation. Two routes and nothing else:
 *   GET /                  the tasks of one conversation (`?conversation_id=`), needs `conversations.read`;
 *   POST /:taskId/done     finish an open task, needs `messages.send` (the permission to act on a conversation), no body.
 * The shop and the person come from the verified membership. No route creates, edits, reopens or deletes a task: the assistant creates through its tool, and a task is finished once.
 */
export function aiFollowupsRouter(
  identity: IdentityStore,
  followups: FollowupsService,
  limits: { shop: RequestHandler; conversations: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  router.get("/", requireShop(identity, "conversations.read"), limits.shop, async (req, res) => {
    const q = parse(listFollowupsQuerySchema, req.query);
    const rows = await followups.list(
      getAuth(req).userId,
      getShop(req).id,
      q.conversation_id,
      q.limit,
    );
    res.json(listFollowupsResponseSchema.parse({ tasks: rows.map(view) }));
  });

  router.post(
    "/:taskId/done",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      parse(markFollowupDoneRequestSchema, req.body ?? {});
      const id = req.params["taskId"];
      if (typeof id !== "string") throw new HttpError(404, "task_not_found", "Task not found");
      res.json(
        followupDoneResponseSchema.parse({
          task: view(
            await followups.markDone(getAuth(req).userId, getShop(req).id, id, req.requestId),
          ),
        }),
      );
    },
  );

  return router;
}
