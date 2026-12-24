import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 33B-1: the SQL of the merchant assistant threads (migration 33), on the transaction of a job (actor `system`, shop of the job).
 * Reads a thread, a message, the earlier messages and the permissions of a person in the shop, and writes ONE thing: the answer of a run.
 * The messages of the person are written by the API (33B-2), never here. Every statement names the shop. No update and no delete.
 */
export interface AssistantThreadRow {
  id: string;
  agentId: string;
  userId: string;
  status: "open" | "archived";
}

export interface AssistantMessageRow {
  id: string;
  threadId: string;
  seq: number;
  role: "user" | "assistant";
  text: string;
}

export interface AssistantStore {
  thread(q: Queryable, shopId: string, threadId: string): Promise<AssistantThreadRow | null>;
  message(q: Queryable, shopId: string, messageId: string): Promise<AssistantMessageRow | null>;
  /** Messages of the thread with a smaller number than `beforeSeq`, NEWEST first, at most `limit`. */
  earlier(
    q: Queryable,
    shopId: string,
    threadId: string,
    beforeSeq: number,
    limit: number,
  ): Promise<AssistantMessageRow[]>;
  /** The permissions of an ACTIVE member of the shop, or null when the person is not one. */
  permissions(q: Queryable, shopId: string, userId: string): Promise<string[] | null>;
  /** True when this run already stored its answer in the thread. */
  answered(q: Queryable, shopId: string, threadId: string, runId: string): Promise<boolean>;
  /** Stores the answer of a run as the next message of the thread. */
  append(
    q: Queryable,
    shopId: string,
    input: { threadId: string; runId: string; text: string },
  ): Promise<void>;
}

const threadRow = z.object({
  id: z.string(),
  agent_id: z.string(),
  user_id: z.string(),
  status: z.enum(["open", "archived"]),
});
const messageRow = z.object({
  id: z.string(),
  thread_id: z.string(),
  seq: z.coerce.number().int().min(1),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
});
const permsRow = z.object({ perms: z.array(z.string()).nullable() });
const toMessage = (r: z.infer<typeof messageRow>): AssistantMessageRow => ({
  id: r.id,
  threadId: r.thread_id,
  seq: r.seq,
  role: r.role,
  text: r.text,
});

export const pgAssistantStore: AssistantStore = {
  async thread(q, shopId, threadId) {
    const { rows } = await q.query(
      `select id, agent_id, user_id, status from public.ai_assistant_threads where id = $1 and shop_id = $2`,
      [threadId, shopId],
    );
    if (!rows[0]) return null;
    const r = threadRow.parse(rows[0]);
    return { id: r.id, agentId: r.agent_id, userId: r.user_id, status: r.status };
  },
  async message(q, shopId, messageId) {
    const { rows } = await q.query(
      `select id, thread_id, seq, role, text from public.ai_assistant_messages where id = $1 and shop_id = $2`,
      [messageId, shopId],
    );
    return rows[0] ? toMessage(messageRow.parse(rows[0])) : null;
  },
  async earlier(q, shopId, threadId, beforeSeq, limit) {
    const { rows } = await q.query(
      `select id, thread_id, seq, role, text from public.ai_assistant_messages where thread_id = $1 and shop_id = $2 and seq < $3 order by seq desc limit $4`,
      [threadId, shopId, beforeSeq, limit],
    );
    return rows.map((r) => toMessage(messageRow.parse(r)));
  },
  async permissions(q, shopId, userId) {
    const { rows } = await q.query(`select private.member_permissions($1, $2) as perms`, [
      shopId,
      userId,
    ]);
    return rows[0] ? permsRow.parse(rows[0]).perms : null;
  },
  async answered(q, shopId, threadId, runId) {
    const { rows } = await q.query(
      `select 1 as one from public.ai_assistant_messages where thread_id = $1 and shop_id = $2 and run_id = $3 limit 1`,
      [threadId, shopId, runId],
    );
    return rows.length > 0;
  },
  async append(q, shopId, input) {
    await q.query(
      `insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text, run_id)
       select $1, $2, coalesce(max(m.seq), 0) + 1, 'assistant', $3, $4 from public.ai_assistant_messages m where m.thread_id = $1 and m.shop_id = $2`,
      [input.threadId, shopId, input.text, input.runId],
    );
  },
};
