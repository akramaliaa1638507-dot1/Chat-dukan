import type { Queryable } from "../../../db/pool.js";

export interface NoteRow {
  id: string;
  conversationId: string;
  kind: "note" | "handoff";
  text: string;
  createdAt: string;
}

/** Read only (phase 136): the notes are written by the database function of migration 54 in an AI run, never here. The shop wall of the transaction decides which shop's rows are visible. */
export interface NotesRepo {
  list(q: Queryable, shopId: string, conversationId: string, limit: number): Promise<NoteRow[]>;
}

export const pgNotesRepo: NotesRepo = {
  async list(q, shopId, conversationId, limit) {
    const { rows } = await q.query<{
      id: string;
      conversation_id: string;
      kind: string;
      text: string;
      created_at: Date | string;
    }>(
      "select id, conversation_id, kind, text, created_at from public.ai_notes where shop_id = $1 and conversation_id = $2 order by created_at desc, id desc limit $3",
      [shopId, conversationId, limit],
    );
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      kind: r.kind === "handoff" ? "handoff" : "note",
      text: r.text,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    }));
  },
};
