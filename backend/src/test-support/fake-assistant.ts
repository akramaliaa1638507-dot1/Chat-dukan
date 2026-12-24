import type { Queryable } from "../db/pool.js";
import type {
  AgentStatus,
  AssistantApiRepo,
  MessageRow,
  ThreadRow,
  ThreadStatus,
} from "../modules/ai/assistant/repo.js";

interface T {
  id: string;
  shopId: string;
  userId: string;
  title: string | null;
  status: ThreadStatus;
  createdAt: string;
}
interface M extends MessageRow {
  shopId: string;
  key: string | null;
}

let n = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const dbError = (code: string): Error => Object.assign(new Error(`db ${code}`), { code });

/**
 * In-memory stand-in for the assistant tables, tests only. It mimics what the database enforces: a person sees only their own threads
 * in their own shop, numbers go 1, 2, 3, a repeated client key writes nothing, an archived thread refuses messages (CD035), 500 messages
 * is the end (23514). It does NOT test the SQL or the row security.
 */
export class FakeAssistantRepo implements AssistantApiRepo {
  threads: T[] = [];
  messages: M[] = [];
  agents = new Map<string, { id: string; status: AgentStatus }>();

  setAgent(shopId: string, status: AgentStatus): string {
    const id = this.agents.get(shopId)?.id ?? uuid();
    this.agents.set(shopId, { id, status });
    return id;
  }
  seedThread(shopId: string, userId: string, title: string | null = null): string {
    const id = uuid();
    this.threads.push({
      id,
      shopId,
      userId,
      title,
      status: "open",
      createdAt: new Date(Date.UTC(2026, 11, 1, 10, this.threads.length)).toISOString(),
    });
    return id;
  }
  seedMessage(shopId: string, threadId: string, role: "user" | "assistant", text: string): void {
    const seq = this.messages.filter((m) => m.thread_id === threadId).length + 1;
    this.messages.push({
      id: uuid(),
      thread_id: threadId,
      seq,
      role,
      text,
      created_at: new Date(Date.UTC(2026, 11, 1, 11, seq)).toISOString(),
      shopId,
      key: null,
    });
  }

  private view(t: T): ThreadRow {
    const ms = this.messages.filter((m) => m.thread_id === t.id);
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      created_at: t.createdAt,
      last_message_at: ms.length ? (ms[ms.length - 1] as M).created_at : null,
      message_count: ms.length,
    };
  }
  private own(shopId: string, userId: string, id: string): T | undefined {
    return this.threads.find((t) => t.id === id && t.shopId === shopId && t.userId === userId);
  }
  private out = (m: M): MessageRow => ({
    id: m.id,
    thread_id: m.thread_id,
    seq: m.seq,
    role: m.role,
    text: m.text,
    created_at: m.created_at,
  });

  agent(_q: Queryable, shopId: string) {
    return Promise.resolve(this.agents.get(shopId) ?? null);
  }
  listThreads(
    _q: Queryable,
    shopId: string,
    userId: string,
    status: ThreadStatus | undefined,
    limit: number,
  ) {
    return Promise.resolve(
      this.threads
        .filter(
          (t) => t.shopId === shopId && t.userId === userId && (!status || t.status === status),
        )
        .map((t) => this.view(t))
        .slice(0, limit),
    );
  }
  getThread(_q: Queryable, shopId: string, userId: string, id: string) {
    const t = this.own(shopId, userId, id);
    return Promise.resolve(t ? this.view(t) : null);
  }
  createThread(
    _q: Queryable,
    shopId: string,
    userId: string,
    _agentId: string,
    title: string | null,
  ) {
    const id = this.seedThread(shopId, userId, title);
    return Promise.resolve(this.view(this.threads.find((t) => t.id === id) as T));
  }
  updateThread(
    _q: Queryable,
    shopId: string,
    userId: string,
    id: string,
    change: { title?: string | null; status?: ThreadStatus },
  ) {
    const t = this.own(shopId, userId, id);
    if (!t) return Promise.resolve(null);
    if (change.title !== undefined) t.title = change.title;
    if (change.status !== undefined) t.status = change.status;
    return Promise.resolve(this.view(t));
  }
  deleteThread(_q: Queryable, shopId: string, userId: string, id: string) {
    const t = this.own(shopId, userId, id);
    if (!t) return Promise.resolve(false);
    this.threads = this.threads.filter((x) => x !== t);
    this.messages = this.messages.filter((m) => m.thread_id !== id);
    return Promise.resolve(true);
  }
  listMessages(_q: Queryable, shopId: string, threadId: string, afterSeq: number, limit: number) {
    return Promise.resolve(
      this.messages
        .filter((m) => m.shopId === shopId && m.thread_id === threadId && m.seq > afterSeq)
        .slice(0, limit)
        .map(this.out),
    );
  }
  messageByKey(_q: Queryable, shopId: string, threadId: string, key: string) {
    const m = this.messages.find(
      (x) => x.shopId === shopId && x.thread_id === threadId && x.key === key,
    );
    return Promise.resolve(m ? this.out(m) : null);
  }
  addUserMessage(_q: Queryable, shopId: string, threadId: string, text: string, key: string) {
    const t = this.threads.find((x) => x.id === threadId && x.shopId === shopId);
    if (!t) return Promise.reject(dbError("CD032"));
    if (t.status !== "open") return Promise.reject(dbError("CD035"));
    if (this.messages.some((m) => m.thread_id === threadId && m.key === key))
      return Promise.resolve(null);
    const seq = this.messages.filter((m) => m.thread_id === threadId).length + 1;
    if (seq > 500) return Promise.reject(dbError("23514"));
    const m: M = {
      id: uuid(),
      thread_id: threadId,
      seq,
      role: "user",
      text,
      created_at: new Date(Date.UTC(2026, 11, 1, 12, 0, seq)).toISOString(),
      shopId,
      key,
    };
    this.messages.push(m);
    return Promise.resolve(this.out(m));
  }
}
