import { Router } from "express";
import type { RequestHandler } from "express";
import { listAiNotesQuerySchema, listAiNotesResponseSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { NotesService } from "../modules/ai/notes/index.js";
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

/**
 * Mounted at /v1/shops/:shopId/ai/notes (phase 136, old name 39B part 7). The internal notes the merchant assistant left on ONE conversation, newest first. Read only, one route, needs
 * `conversations.read` (the permission of the conversation itself). The shop and the person come from the verified membership; the query names only the conversation and a page size.
 * No route here creates, changes or deletes a note, and the assistant has no route: it writes through its tool.
 */
export function aiNotesRouter(
  identity: IdentityStore,
  notes: NotesService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  router.get("/", requireShop(identity, "conversations.read"), limits.shop, async (req, res) => {
    const q = parse(listAiNotesQuerySchema, req.query);
    const rows = await notes.list(getAuth(req).userId, getShop(req).id, q.conversation_id, q.limit);
    res.json(
      listAiNotesResponseSchema.parse({
        notes: rows.map((n) => ({
          id: n.id,
          conversation_id: n.conversationId,
          kind: n.kind,
          text: n.text,
          created_at: n.createdAt,
        })),
      }),
    );
  });

  return router;
}
