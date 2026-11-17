import type { Queryable } from "../db/pool.js";
import type {
  ClaimOptions,
  ClaimedOutboxEvent,
  FailOutcome,
  OutboxEventInput,
  OutboxRepo,
  OutboxRow,
  OutboxWriteResult,
} from "../jobs/outbox.js";
import type {
  DeadLetter,
  DeadLetterRepo,
  DeadLetterSource,
  QueueStat,
} from "../jobs/dead-letters.js";
import type { FakeClock, FakeWebhookInbox } from "./fake-webhooks.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

export interface FakeOutboxEvent {
  id: string;
  shop_id: string;
  idempotency_key: string;
  event_type: string;
  aggregate_type: string | null;
  aggregate_id: string | null;
  thread_key: string | null;
  payload: Record<string, unknown>;
  status: "pending" | "processing" | "processed" | "failed" | "dead";
  attempts: number;
  available_at: number;
  locked_until: number | null;
  created_at: number;
  processed_at: number | null;
  last_error: string | null;
}
interface Store {
  events: FakeOutboxEvent[];
  seq: number;
}
const sqlError = (code: string, message: string) => Object.assign(new Error(message), { code });

/**
 * In-memory stand-in for migration 16's functions, used only in tests. It keeps the rules the code relies on: an event is written for the
 * shop of the transaction only, a repeated key returns the first row, the claim takes at most `perShop` rows of a shop in flight, one
 * row per thread, round robin across shops, skips excluded types, counts a lapsed lease as an attempt (dead after the maximum), and a
 * row is finished only inside a transaction of its own shop while it is still leased. It does NOT test the SQL (supabase/tests/job_queue.sql does).
 */
export class FakeOutbox implements OutboxRepo {
  constructor(
    private readonly env: FakePrivacyEnv,
    readonly clock: FakeClock = { now: Date.UTC(2026, 10, 12, 10, 0, 0) },
  ) {}

  get store(): Store {
    return (this.env.state["outbox"] ??= { events: [], seq: 0 }) as Store;
  }
  get events(): FakeOutboxEvent[] {
    return this.store.events;
  }
  byKey(shopId: string, key: string): FakeOutboxEvent | undefined {
    return this.events.find((e) => e.shop_id === shopId && e.idempotency_key === key);
  }
  private shop(): string | null {
    return this.env.contexts.at(-1)?.shopId ?? null;
  }

  enqueue(_q: Queryable, i: OutboxEventInput): Promise<OutboxWriteResult> {
    const shop = this.shop();
    if (shop === null || i.shopId !== shop)
      return Promise.reject(
        sqlError("42501", "an outbox event is written for the shop of the transaction only"),
      );
    const existing = this.byKey(i.shopId, i.idempotencyKey);
    if (existing) return Promise.resolve({ id: existing.id, inserted: false });
    if (JSON.stringify(i.payload ?? {}).length > 4096)
      return Promise.reject(sqlError("23514", "payload too large"));
    this.store.seq += 1;
    const id = `00000000-0000-4000-a000-${String(this.store.seq).padStart(12, "0")}`;
    this.events.push({
      id,
      shop_id: i.shopId,
      idempotency_key: i.idempotencyKey,
      event_type: i.eventType,
      aggregate_type: i.aggregateType ?? null,
      aggregate_id: i.aggregateId ?? null,
      thread_key: i.threadKey ?? null,
      payload: { ...(i.payload ?? {}) },
      status: "pending",
      attempts: 0,
      available_at: i.availableAt ? i.availableAt.getTime() : this.clock.now,
      locked_until: null,
      created_at: this.clock.now,
      processed_at: null,
      last_error: null,
    });
    return Promise.resolve({ id, inserted: true });
  }

  claim(_q: Queryable, o: ClaimOptions): Promise<ClaimedOutboxEvent[]> {
    if (
      o.limit < 1 ||
      o.limit > 200 ||
      o.perShop < 1 ||
      o.perShop > 50 ||
      o.leaseSeconds < 5 ||
      o.leaseSeconds > 3600 ||
      o.maxAttempts < 1 ||
      o.maxAttempts > 50
    ) {
      return Promise.reject(sqlError("22023", "claim limits out of range"));
    }
    const now = this.clock.now;
    for (const e of this.events) {
      if (
        e.status === "processing" &&
        e.locked_until !== null &&
        e.locked_until < now &&
        e.attempts >= o.maxAttempts
      ) {
        e.status = "dead";
        e.locked_until = null;
        e.last_error = "lease expired too many times";
      }
    }
    const due = (e: FakeOutboxEvent) =>
      e.attempts < o.maxAttempts &&
      !o.excludeTypes.includes(e.event_type) &&
      (((e.status === "pending" || e.status === "failed") && e.available_at <= now) ||
        (e.status === "processing" && e.locked_until !== null && e.locked_until < now));
    const running = this.events.filter(
      (e) => e.status === "processing" && e.locked_until !== null && e.locked_until >= now,
    );
    const order = (a: FakeOutboxEvent, b: FakeOutboxEvent) =>
      a.available_at - b.available_at || a.id.localeCompare(b.id);

    const shops = [...new Set(this.events.filter(due).map((e) => e.shop_id))];
    const picked: { e: FakeOutboxEvent; rank: number }[] = [];
    for (const shop of shops) {
      const busy = running.filter((e) => e.shop_id === shop);
      const busyThreads = new Set(
        busy.map((e) => e.thread_key).filter((t): t is string => t !== null),
      );
      const seenThreads = new Set<string>();
      const free = this.events
        .filter((e) => e.shop_id === shop && due(e))
        .sort(order)
        .slice(0, o.perShop * 4)
        .filter((e) => {
          if (e.thread_key === null) return true;
          if (busyThreads.has(e.thread_key) || seenThreads.has(e.thread_key)) return false;
          seenThreads.add(e.thread_key);
          return true;
        });
      free
        .slice(0, Math.max(o.perShop - busy.length, 0))
        .forEach((e, i) => picked.push({ e, rank: i + 1 }));
    }
    const chosen = picked.sort((a, b) => a.rank - b.rank || order(a.e, b.e)).slice(0, o.limit);
    return Promise.resolve(
      chosen.map(({ e }) => {
        e.status = "processing";
        e.locked_until = now + o.leaseSeconds * 1000;
        e.attempts += 1;
        return {
          id: e.id,
          shopId: e.shop_id,
          eventType: e.event_type,
          threadKey: e.thread_key,
          attempts: e.attempts,
        };
      }),
    );
  }

  get(_q: Queryable, id: string): Promise<OutboxRow | null> {
    const shop = this.shop();
    const e = this.events.find((x) => x.id === id && shop !== null && x.shop_id === shop);
    if (!e) return Promise.resolve(null);
    return Promise.resolve({
      id: e.id,
      shopId: e.shop_id,
      eventType: e.event_type,
      aggregateType: e.aggregate_type,
      aggregateId: e.aggregate_id,
      threadKey: e.thread_key,
      payload: e.payload,
      status: e.status,
      attempts: e.attempts,
    });
  }

  complete(_q: Queryable, id: string): Promise<boolean> {
    const shop = this.shop();
    const e = this.events.find(
      (x) => x.id === id && x.shop_id === shop && x.status === "processing",
    );
    if (!e) return Promise.resolve(false);
    e.status = "processed";
    e.processed_at = this.clock.now;
    e.locked_until = null;
    e.last_error = null;
    return Promise.resolve(true);
  }

  fail(
    _q: Queryable,
    id: string,
    error: string,
    retryAfterSeconds: number,
    permanent: boolean,
    maxAttempts: number,
  ): Promise<FailOutcome> {
    if (retryAfterSeconds < 0 || retryAfterSeconds > 86_400 || maxAttempts < 1)
      return Promise.reject(sqlError("22023", "fail limits out of range"));
    const shop = this.shop();
    const e = this.events.find(
      (x) => x.id === id && x.shop_id === shop && x.status === "processing",
    );
    if (!e) return Promise.resolve("ignored");
    e.status = permanent || e.attempts >= maxAttempts ? "dead" : "failed";
    e.locked_until = null;
    e.available_at = this.clock.now + retryAfterSeconds * 1000;
    e.last_error = error.slice(0, 500);
    return Promise.resolve(e.status);
  }

  purge(_q: Queryable, olderThanDays: number): Promise<number> {
    if (olderThanDays < 7)
      return Promise.reject(sqlError("22023", "retention below 7 days is refused"));
    const cutoff = this.clock.now - olderThanDays * 86_400_000;
    const before = this.events.length;
    this.store.events = this.events.filter(
      (e) => !(e.status === "processed" && (e.processed_at ?? 0) < cutoff),
    );
    return Promise.resolve(before - this.store.events.length);
  }
}

/** Dead letters across the fake outbox and the fake webhook inbox, like private.list_dead_letters and replay_dead_letter. */
export class FakeDeadLetters implements DeadLetterRepo {
  constructor(
    private readonly outbox: FakeOutbox,
    private readonly inbox: FakeWebhookInbox,
  ) {}

  list(_q: Queryable, limit: number, before: Date | null): Promise<DeadLetter[]> {
    const all: DeadLetter[] = [
      ...this.outbox.events
        .filter((e) => e.status === "dead")
        .map((e) => ({
          source: "outbox" as const,
          id: e.id,
          shopId: e.shop_id,
          kind: e.event_type,
          attempts: e.attempts,
          lastError: e.last_error,
          createdAt: new Date(e.created_at),
        })),
      ...this.inbox.events
        .filter((e) => e.status === "dead" && e.shop_id !== null)
        .map((e) => ({
          source: "webhook" as const,
          id: e.id,
          shopId: e.shop_id as string,
          kind: `${e.provider_key}:${e.event_type}`,
          attempts: e.attempts,
          lastError: e.last_error,
          createdAt: new Date(e.received_at),
        })),
    ];
    return Promise.resolve(
      all
        .filter((d) => before === null || d.createdAt < before)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit),
    );
  }

  replay(_q: Queryable, source: DeadLetterSource, id: string): Promise<boolean> {
    if (source === "outbox") {
      const e = this.outbox.events.find((x) => x.id === id && x.status === "dead");
      if (!e) return Promise.resolve(false);
      Object.assign(e, {
        status: "pending",
        attempts: 0,
        available_at: this.outbox.clock.now,
        locked_until: null,
        last_error: null,
      });
      return Promise.resolve(true);
    }
    const w = this.inbox.events.find(
      (x) => x.id === id && x.status === "dead" && x.payload_purged_at === null,
    );
    if (!w) return Promise.resolve(false);
    Object.assign(w, {
      status: "accepted",
      attempts: 0,
      next_attempt_at: this.inbox.clock.now,
      locked_until: null,
      last_error: null,
    });
    return Promise.resolve(true);
  }

  stats(_q: Queryable): Promise<QueueStat[]> {
    const out: QueueStat[] = [];
    const now = this.outbox.clock.now;
    for (const status of ["pending", "processing", "failed", "dead"] as const) {
      const rows = this.outbox.events.filter((e) => e.status === status);
      if (rows.length > 0)
        out.push({
          source: "outbox",
          status,
          count: rows.length,
          oldestAgeSeconds: Math.max(
            0,
            Math.round(
              (now -
                Math.min(
                  ...rows.map((e) =>
                    status === "pending" || status === "failed" ? e.available_at : e.created_at,
                  ),
                )) /
                1000,
            ),
          ),
        });
    }
    return Promise.resolve(out);
  }
}
