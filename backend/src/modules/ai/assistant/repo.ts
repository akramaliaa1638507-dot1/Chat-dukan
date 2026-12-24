import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 33B-2: the SQL of the assistant threads for the API (migration 33), on the transaction of a signed-in member (actor `user`, shop and
 * person of the transaction). Row security already pins every statement to the person's own threads; every statement here names the shop
 * AND the person anyway, so a policy that is wrong in one place is still not enough to read another person's thread.
 * No statement updates or deletes a message. A thread is changed only in `title` and `status` (the column rights of migration 33).
 */
export type AgentStatus = "active" | "paused" | "disabled";
export type ThreadStatus = "open" | "archived";

export interface ThreadRow {
  id: string;
  title: string | null;
  status: ThreadStatus;
  created_at: Date | string;
  last_message_at: Date | string | null;
  message_count: number;
}
export interface MessageRow {
  id: string;
  thread_id: string;
  seq: number;
  role: "user" | "assistant";
  text: string;
  created_at: Date | string;
}

export interface AssistantApiRepo {
  /** The shop's merchant assistant (one row per shop and kind), or null when it was never set up. */
  agent(q: Queryable, shopId: string): Promise<{ id: string; status: AgentStatus } | null>;
  /** The person's own threads, the most recently used first. */
  listThreads(
    q: Queryable,
    shopId: string,
    userId: string,
    status: ThreadStatus | undefined,
    limit: number,
  ): Promise<ThreadRow[]>;
  getThread(
    q: Queryable,
    shopId: string,
    userId: string,
    threadId: string,
  ): Promise<ThreadRow | null>;
  createThread(
    q: Queryable,
    shopId: string,
    userId: string,
    agentId: string,
    title: string | null,
  ): Promise<ThreadRow>;
  /** Null when the thread is not the person's. `title: undefined` leaves the title alone, `null` removes it. */
  updateThread(
    q: Queryable,
    shopId: string,
    userId: string,
    threadId: string,
    change: { title?: string | null; status?: ThreadStatus },
  ): Promise<ThreadRow | null>;
  deleteThread(q: Queryable, shopId: string, userId: string, threadId: string): Promise<boolean>;
  /** Messages with a number above `afterSeq`, oldest first. The caller has already checked that the thread is the person's. */
  listMessages(
    q: Queryable,
    shopId: string,
    threadId: string,
    afterSeq: number,
    limit: number,
  ): Promise<MessageRow[]>;
  messageByKey(
    q: Queryable,
    shopId: string,
    threadId: string,
    clientKey: string,
  ): Promise<MessageRow | null>;
  /** The next user message of the thread. Null when this client key was already used in the thread (a repeated send): nothing is written. */
  addUserMessage(
    q: Queryable,
    shopId: string,
    threadId: string,
    text: string,
    clientKey: string,
  ): Promise<MessageRow | null>;
}

const agentRow = z.object({ id: z.string(), status: z.enum(["active", "paused", "disabled"]) });
const threadRow = z.object({
  id: z.string(),
  title: z.string().nullable(),
  status: z.enum(["open", "archived"]),
  created_at: z.union([z.date(), z.string()]),
  last_message_at: z.union([z.date(), z.string()]).nullable(),
  message_count: z.coerce.number().int().min(0),
});
const messageRow = z.object({
  id: z.string(),
  thread_id: z.string(),
  seq: z.coerce.number().int().min(1),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  created_at: z.union([z.date(), z.string()]),
});

/** The count and the last time are computed when listed: no counter is kept on the thread (brief item 379 f). */
const THREAD_SELECT = `select t.id, t.title, t.status, t.created_at,
       (select max(m.created_at) from public.ai_assistant_messages m where m.thread_id = t.id and m.shop_id = t.shop_id) as last_message_at,
       (select count(*) from public.ai_assistant_messages m where m.thread_id = t.id and m.shop_id = t.shop_id) as message_count
  from public.ai_assistant_threads t`;

export const pgAssistantApiRepo: AssistantApiRepo = {
  async agent(q, shopId) {
    const { rows } = await q.query(
      `select id, status from public.ai_agents where shop_id = $1 and kind = 'merchant_assistant'`,
      [shopId],
    );
    return rows[0] ? agentRow.parse(rows[0]) : null;
  },
  async listThreads(q, shopId, userId, status, limit) {
    const { rows } = await q.query(
      `${THREAD_SELECT} where t.shop_id = $1 and t.user_id = $2 and ($3::text is null or t.status = $3)
       order by coalesce((select max(m.created_at) from public.ai_assistant_messages m where m.thread_id = t.id and m.shop_id = t.shop_id), t.created_at) desc, t.id
       limit $4`,
      [shopId, userId, status ?? null, limit],
    );
    return rows.map((r) => threadRow.parse(r));
  },
  async getThread(q, shopId, userId, threadId) {
    const { rows } = await q.query(
      `${THREAD_SELECT} where t.id = $1 and t.shop_id = $2 and t.user_id = $3`,
      [threadId, shopId, userId],
    );
    return rows[0] ? threadRow.parse(rows[0]) : null;
  },
  async createThread(q, shopId, userId, agentId, title) {
    const { rows } = await q.query<{ id: string }>(
      `insert into public.ai_assistant_threads (shop_id, agent_id, user_id, title) values ($1, $2, $3, $4) returning id`,
      [shopId, agentId, userId, title],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("assistant thread insert returned no row");
    const made = await this.getThread(q, shopId, userId, id);
    if (!made) throw new Error("assistant thread not readable after insert");
    return made;
  },
  async updateThread(q, shopId, userId, threadId, change) {
    const { rows } = await q.query<{ id: string }>(
      `update public.ai_assistant_threads
          set title = case when $4::boolean then $5::text else title end,
              status = coalesce($6::text, status)
        where id = $1 and shop_id = $2 and user_id = $3
        returning id`,
      [
        threadId,
        shopId,
        userId,
        change.title !== undefined,
        change.title ?? null,
        change.status ?? null,
      ],
    );
    return rows[0] ? this.getThread(q, shopId, userId, threadId) : null;
  },
  async deleteThread(q, shopId, userId, threadId) {
    const { rows } = await q.query<{ id: string }>(
      `delete from public.ai_assistant_threads where id = $1 and shop_id = $2 and user_id = $3 returning id`,
      [threadId, shopId, userId],
    );
    return rows.length > 0;
  },
  async listMessages(q, shopId, threadId, afterSeq, limit) {
    const { rows } = await q.query(
      `select id, thread_id, seq, role, text, created_at from public.ai_assistant_messages where thread_id = $1 and shop_id = $2 and seq > $3 order by seq asc limit $4`,
      [threadId, shopId, afterSeq, limit],
    );
    return rows.map((r) => messageRow.parse(r));
  },
  async messageByKey(q, shopId, threadId, clientKey) {
    const { rows } = await q.query(
      `select id, thread_id, seq, role, text, created_at from public.ai_assistant_messages where thread_id = $1 and shop_id = $2 and client_key = $3`,
      [threadId, shopId, clientKey],
    );
    return rows[0] ? messageRow.parse(rows[0]) : null;
  },
  async addUserMessage(q, shopId, threadId, text, clientKey) {
    // The number is taken inside the insert. The database checks it again (trigger) and refuses a clash with a message written at the same moment.
    const { rows } = await q.query(
      `insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text, client_key)
       select $1, $2, coalesce(max(m.seq), 0) + 1, 'user', $3, $4 from public.ai_assistant_messages m where m.thread_id = $1 and m.shop_id = $2
       on conflict on constraint ai_assistant_messages_client_key do nothing
       returning id, thread_id, seq, role, text, created_at`,
      [threadId, shopId, text, clientKey],
    );
    return rows[0] ? messageRow.parse(rows[0]) : null;
  },
};
