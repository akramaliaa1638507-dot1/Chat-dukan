import type {
  AssistantMessage,
  AssistantMessageList,
  AssistantThread,
  AssistantThreadList,
  CreateAssistantThreadRequest,
  ListAssistantMessagesQuery,
  ListAssistantThreadsQuery,
  SendAssistantMessageRequest,
  SendAssistantMessageResult,
  UpdateAssistantThreadRequest,
} from "@chatdukan/shared";
import { ASSISTANT_LIMITS } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { Outbox } from "../../../jobs/outbox.js";
import { HttpError } from "../../../problem.js";
import { assistantMessageEvent } from "./events.js";
import type { AssistantApiRepo, MessageRow, ThreadRow } from "./repo.js";

export interface AssistantService {
  list(
    userId: string,
    shop: { id: string },
    query: ListAssistantThreadsQuery,
  ): Promise<AssistantThreadList>;
  create(
    userId: string,
    shop: { id: string },
    body: CreateAssistantThreadRequest,
  ): Promise<AssistantThread>;
  get(userId: string, shop: { id: string }, threadId: string): Promise<AssistantThread>;
  update(
    userId: string,
    shop: { id: string },
    threadId: string,
    body: UpdateAssistantThreadRequest,
  ): Promise<AssistantThread>;
  remove(userId: string, shop: { id: string }, threadId: string): Promise<void>;
  messages(
    userId: string,
    shop: { id: string },
    threadId: string,
    query: ListAssistantMessagesQuery,
  ): Promise<AssistantMessageList>;
  send(
    userId: string,
    shop: { id: string },
    threadId: string,
    body: SendAssistantMessageRequest,
  ): Promise<SendAssistantMessageResult>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableAssistantService: AssistantService = unavailable<AssistantService>();

const notFound = (): HttpError => new HttpError(404, "thread_not_found", "Thread not found");
const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : d);

export const toThread = (r: ThreadRow): AssistantThread => ({
  id: r.id,
  title: r.title,
  status: r.status,
  created_at: iso(r.created_at),
  last_message_at: r.last_message_at === null ? null : iso(r.last_message_at),
  message_count: r.message_count,
});
export const toMessage = (r: MessageRow): AssistantMessage => ({
  id: r.id,
  thread_id: r.thread_id,
  seq: r.seq,
  role: r.role,
  text: r.text,
  created_at: iso(r.created_at),
});

/**
 * The refusals of the triggers of migration 33 (the codes CD030 to CD035), the limits of its check constraints and a message number clash,
 * as clear answers. Anything else goes to the error handler (a 500 with no detail).
 */
export function mapAssistantDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "CD030":
    case "CD033":
      return new HttpError(403, "forbidden", "You may not use the assistant in this shop");
    case "CD031":
      return new HttpError(403, "forbidden", "Not allowed");
    case "CD032":
      return notFound();
    case "CD035":
      return new HttpError(409, "thread_archived", "This thread is archived");
    case "CD034":
    case "23505":
      return new HttpError(
        409,
        "message_conflict",
        "Another message was sent at the same moment, try again",
      );
    case "23514":
      return new HttpError(409, "thread_full", "This thread is full, start a new one");
    default:
      return err;
  }
}

/**
 * The assistant threads of the signed-in member (phase 33B-2). Every call is ONE shop transaction by the verified user. A thread is private to
 * the person: every read and write names the person from the token, so another member, even an owner of the shop, gets `thread_not_found`.
 * A sent message and its outbox event are written in the SAME transaction: the event exists if and only if the message does. Nothing here
 * calls the AI or starts a run; the worker job `ai.assistant_message` (start.ts) does, with the permissions of the person at that moment.
 * No audit row: a thread is private and a message is not a change of the shop (the run and its tool calls are recorded by the runtime).
 */
export function createAssistantService(deps: {
  tx: TxRunner;
  repo: AssistantApiRepo;
  outbox: Pick<Outbox, "enqueue">;
}): AssistantService {
  const { tx, repo, outbox } = deps;
  const run = <T>(
    userId: string,
    shop: { id: string },
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> =>
    tx.inShopTx(userId, shop.id, fn).catch((err: unknown) => {
      throw mapAssistantDbError(err);
    });
  const owned = async (
    q: Queryable,
    userId: string,
    shop: { id: string },
    threadId: string,
  ): Promise<ThreadRow> => {
    const t = await repo.getThread(q, shop.id, userId, threadId);
    if (!t) throw notFound();
    return t;
  };

  return {
    list: (userId, shop, query) =>
      run(userId, shop, async (q) => {
        const [agent, rows] = await Promise.all([
          repo.agent(q, shop.id),
          repo.listThreads(q, shop.id, userId, query.status, ASSISTANT_LIMITS.threadListMax),
        ]);
        return { threads: rows.map(toThread), assistant_available: agent?.status === "active" };
      }),

    create: (userId, shop, body) =>
      run(userId, shop, async (q) => {
        const agent = await repo.agent(q, shop.id);
        if (!agent || agent.status !== "active")
          throw new HttpError(
            409,
            "assistant_unavailable",
            "The assistant of this shop is not switched on",
          );
        return toThread(await repo.createThread(q, shop.id, userId, agent.id, body.title ?? null));
      }),

    get: (userId, shop, threadId) =>
      run(userId, shop, async (q) => toThread(await owned(q, userId, shop, threadId))),

    update: (userId, shop, threadId, body) =>
      run(userId, shop, async (q) => {
        const changed = await repo.updateThread(q, shop.id, userId, threadId, {
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
        });
        if (!changed) throw notFound();
        return toThread(changed);
      }),

    remove: (userId, shop, threadId) =>
      run(userId, shop, async (q) => {
        if (!(await repo.deleteThread(q, shop.id, userId, threadId))) throw notFound();
      }),

    messages: (userId, shop, threadId, query) =>
      run(userId, shop, async (q) => {
        await owned(q, userId, shop, threadId);
        return {
          messages: (
            await repo.listMessages(q, shop.id, threadId, query.after_seq, query.limit)
          ).map(toMessage),
        };
      }),

    send: (userId, shop, threadId, body) =>
      run(userId, shop, async (q) => {
        const thread = await owned(q, userId, shop, threadId);
        if (thread.status !== "open")
          throw new HttpError(409, "thread_archived", "This thread is archived");
        // A repeated send of the same key answers with the stored message and writes nothing (no second event).
        const earlier = await repo.messageByKey(q, shop.id, threadId, body.idempotency_key);
        if (earlier) return { message: toMessage(earlier), replayed: true };
        const agent = await repo.agent(q, shop.id);
        if (!agent || agent.status !== "active")
          throw new HttpError(
            409,
            "assistant_unavailable",
            "The assistant of this shop is not switched on",
          );
        const added = await repo.addUserMessage(
          q,
          shop.id,
          threadId,
          body.text,
          body.idempotency_key,
        );
        if (!added) {
          // The same key arrived between the read above and the insert: still a replay.
          const same = await repo.messageByKey(q, shop.id, threadId, body.idempotency_key);
          if (!same)
            throw new HttpError(
              409,
              "message_conflict",
              "Another message was sent at the same moment, try again",
            );
          return { message: toMessage(same), replayed: true };
        }
        await outbox.enqueue(q, assistantMessageEvent(shop.id, threadId, added.id));
        return { message: toMessage(added), replayed: false };
      }),
  };
}
