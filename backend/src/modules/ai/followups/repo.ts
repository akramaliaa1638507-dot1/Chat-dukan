import type { Queryable } from "../../../db/pool.js";

export interface TaskRow {
  id: string;
  conversationId: string;
  title: string;
  dueAt: string | null;
  status: "open" | "done";
  doneAt: string | null;
  createdAt: string;
}

/**
 * Phase 143: a person reads the follow-up tasks of a conversation and finishes an open one. Tasks are created only by the database function of migration 57 in an AI run, never here. The shop wall of the
 * transaction decides which shop's rows are visible; the only change this code makes is open to done, on the three columns the database lets the backend update.
 */
export interface FollowupsRepo {
  list(q: Queryable, shopId: string, conversationId: string, limit: number): Promise<TaskRow[]>;
  /** Marks the task done if it is open; returns the task as it is afterwards (already done stays as it was), or null when this shop has no such task. */
  markDone(
    q: Queryable,
    shopId: string,
    taskId: string,
    userId: string,
  ): Promise<{ task: TaskRow; changed: boolean } | null>;
}

type DbRow = {
  id: string;
  conversation_id: string;
  title: string;
  due_at: Date | string | null;
  status: string;
  done_at: Date | string | null;
  created_at: Date | string;
};
const iso = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? v.toISOString() : v;
const toTask = (r: DbRow): TaskRow => ({
  id: r.id,
  conversationId: r.conversation_id,
  title: r.title,
  dueAt: iso(r.due_at),
  status: r.status === "done" ? "done" : "open",
  doneAt: iso(r.done_at),
  createdAt: iso(r.created_at) ?? "",
});
const COLS = "id, conversation_id, title, due_at, status, done_at, created_at";

export const pgFollowupsRepo: FollowupsRepo = {
  async list(q, shopId, conversationId, limit) {
    const { rows } = await q.query<DbRow>(
      `select ${COLS} from public.followup_tasks where shop_id = $1 and conversation_id = $2
        order by (status = 'done'), case when status = 'open' then due_at end nulls last, case when status = 'open' then created_at end, done_at desc, id desc limit $3`,
      [shopId, conversationId, limit],
    );
    return rows.map(toTask);
  },
  async markDone(q, shopId, taskId, userId) {
    const upd = await q.query<DbRow>(
      `update public.followup_tasks set status = 'done', done_at = now(), done_by = $3 where shop_id = $1 and id = $2 and status = 'open' returning ${COLS}`,
      [shopId, taskId, userId],
    );
    const done = upd.rows[0];
    if (done) return { task: toTask(done), changed: true };
    const { rows } = await q.query<DbRow>(
      `select ${COLS} from public.followup_tasks where shop_id = $1 and id = $2`,
      [shopId, taskId],
    );
    const existing = rows[0];
    return existing ? { task: toTask(existing), changed: false } : null;
  },
};
