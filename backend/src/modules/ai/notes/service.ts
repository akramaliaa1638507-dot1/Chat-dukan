import type { TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { NoteRow, NotesRepo } from "./repo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Phase 136: a person reads the notes the assistant left on one conversation. Read only. Every call runs in a shop transaction of the person, so the shop wall of the database applies; a
 * conversation of another shop simply has no notes here (an empty list, the same answer as a conversation with none, so nothing leaks). The permission (`conversations.read`) is checked by the route.
 */
export interface NotesService {
  list(userId: string, shopId: string, conversationId: string, limit?: number): Promise<NoteRow[]>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableNotesService: NotesService = unavailable<NotesService>();

export function createNotesService(deps: { tx: TxRunner; repo: NotesRepo }): NotesService {
  const { tx, repo } = deps;
  return {
    list: (userId, shopId, conversationId, limit) => {
      if (!UUID.test(conversationId))
        return Promise.reject(
          new HttpError(404, "conversation_not_found", "Conversation not found"),
        );
      const n = Math.min(Math.max(limit ?? 50, 1), 100);
      return tx.inShopTx(userId, shopId, (q) => repo.list(q, shopId, conversationId, n));
    },
  };
}
