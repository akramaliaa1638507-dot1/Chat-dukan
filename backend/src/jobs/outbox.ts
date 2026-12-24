import { z } from "zod";
import type { Queryable, TxRunner } from "../db/pool.js";
import type { FailOutcome } from "../webhooks/repo.js";
import { CLAIM_MAX_ATTEMPTS, outboxPayloadSchema } from "./catalog.js";
import { type RetryPolicy, retryDelaySeconds } from "./backoff.js";

export type { FailOutcome };

export const OUTBOX_PER_SHOP_DEFAULT = 3;
export const OUTBOX_RETENTION_DAYS = 30;

export interface OutboxEventInput {
  /** Must be the shop of the transaction the call runs in; the database refuses anything else. */
  shopId: string;
  eventType: string;
  /** Writing the same key twice for one shop writes one row (a retried request). */
  idempotencyKey: string;
  aggregateType?: string | null;
  aggregateId?: string | null;
  /** Rows with the same thread key of one shop never run at the same time. */
  threadKey?: string | null;
  /** Ids and small flags only (outboxPayloadSchema). */
  payload?: Record<string, string | number | boolean | null>;
  /** Not before this time. Default: now. */
  availableAt?: Date | null;
}

export interface OutboxWriteResult {
  id: string;
  /** False when the key was already used: nothing was added. */
  inserted: boolean;
}

export interface ClaimedOutboxEvent {
  id: string;
  shopId: string;
  eventType: string;
  threadKey: string | null;
  attempts: number;
}

export interface OutboxRow {
  id: string;
  shopId: string;
  eventType: string;
  aggregateType: string | null;
  aggregateId: string | null;
  threadKey: string | null;
  payload: Record<string, unknown>;
  status: "pending" | "processing" | "processed" | "failed" | "dead";
  attempts: number;
}

export interface ClaimOptions {
  limit: number;
  perShop: number;
  leaseSeconds: number;
  maxAttempts: number;
  excludeTypes: readonly string[];
}

/** Storage of the outbox. Every method calls a narrow database function of migration 16, never a table directly (except the read of one row). */
export interface OutboxRepo {
  enqueue(q: Queryable, input: OutboxEventInput): Promise<OutboxWriteResult>;
  claim(q: Queryable, o: ClaimOptions): Promise<ClaimedOutboxEvent[]>;
  /** Reads one row of the shop of the transaction (row level security). */
  get(q: Queryable, id: string): Promise<OutboxRow | null>;
  complete(q: Queryable, id: string): Promise<boolean>;
  fail(
    q: Queryable,
    id: string,
    error: string,
    retryAfterSeconds: number,
    permanent: boolean,
    maxAttempts: number,
  ): Promise<FailOutcome>;
  purge(q: Queryable, olderThanDays: number): Promise<number>;
}

export const pgOutboxRepo: OutboxRepo = {
  async enqueue(q, i) {
    const { rows } = await q.query<{ event_id: string; inserted: boolean }>(
      "select event_id, inserted from private.enqueue_outbox_event($1, $2, $3, $4, $5, $6, $7::jsonb, $8)",
      [
        i.shopId,
        i.eventType,
        i.idempotencyKey,
        i.aggregateType ?? null,
        i.aggregateId ?? null,
        i.threadKey ?? null,
        JSON.stringify(i.payload ?? {}),
        i.availableAt ?? null,
      ],
    );
    const r = rows[0];
    if (!r) throw new Error("outbox returned no row");
    return { id: r.event_id, inserted: r.inserted };
  },

  async claim(q, o) {
    const { rows } = await q.query<{
      event_id: string;
      shop_id: string;
      event_type: string;
      thread_key: string | null;
      attempts: number;
    }>(
      "select event_id, shop_id, event_type, thread_key, attempts from private.claim_outbox_events($1, $2, $3, $4, $5::text[])",
      [o.limit, o.perShop, o.leaseSeconds, o.maxAttempts, [...o.excludeTypes]],
    );
    return rows.map((r) => ({
      id: r.event_id,
      shopId: r.shop_id,
      eventType: r.event_type,
      threadKey: r.thread_key,
      attempts: Number(r.attempts),
    }));
  },

  async get(q, id) {
    const { rows } = await q.query<{
      id: string;
      shop_id: string;
      event_type: string;
      aggregate_type: string | null;
      aggregate_id: string | null;
      thread_key: string | null;
      payload: Record<string, unknown>;
      status: OutboxRow["status"];
      attempts: number;
    }>(
      "select id, shop_id, event_type, aggregate_type, aggregate_id, thread_key, payload, status, attempts from private.outbox_events where id = $1",
      [id],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      shopId: r.shop_id,
      eventType: r.event_type,
      aggregateType: r.aggregate_type,
      aggregateId: r.aggregate_id,
      threadKey: r.thread_key,
      payload: r.payload,
      status: r.status,
      attempts: Number(r.attempts),
    };
  },

  async complete(q, id) {
    const { rows } = await q.query<{ ok: boolean }>(
      "select private.complete_outbox_event($1) as ok",
      [id],
    );
    return rows[0]?.ok === true;
  },

  async fail(q, id, error, retryAfterSeconds, permanent, maxAttempts) {
    const { rows } = await q.query<{ outcome: FailOutcome }>(
      "select private.fail_outbox_event($1, $2, $3, $4, $5) as outcome",
      [id, error, retryAfterSeconds, permanent, maxAttempts],
    );
    return rows[0]?.outcome ?? "ignored";
  },

  async purge(q, olderThanDays) {
    const { rows } = await q.query<{ n: number }>("select private.purge_outbox_events($1) as n", [
      olderThanDays,
    ]);
    return Number(rows[0]?.n ?? 0);
  },
};

const eventInputSchema = z.object({
  shopId: z.string().uuid(),
  eventType: z
    .string()
    .max(64)
    .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$/),
  idempotencyKey: z.string().min(1).max(200),
  aggregateType: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .nullish(),
  aggregateId: z.string().uuid().nullish(),
  threadKey: z.string().min(1).max(100).nullish(),
  payload: outboxPayloadSchema.optional(),
  availableAt: z.date().nullish(),
});

export class OutboxInputError extends Error {
  override readonly name = "OutboxInputError";
}

/**
 * The outbox as business code and the worker use it.
 *  - `enqueue` is called INSIDE the transaction of the business change (`q` is that transaction), so the event exists if and only if the
 *    change committed. It checks the shape first (ids and small flags only); the database then checks the shop.
 *  - the other methods are for the worker: claim sees rows of every shop (a narrow function), and finishing a row runs in a transaction of
 *    that row's shop, so a row can only be finished by a transaction of its own shop.
 */
export interface Outbox {
  enqueue(q: Queryable, input: OutboxEventInput): Promise<OutboxWriteResult>;
  claim(o?: Partial<ClaimOptions>): Promise<ClaimedOutboxEvent[]>;
  read(shopId: string, id: string): Promise<OutboxRow | null>;
  complete(shopId: string, id: string): Promise<boolean>;
  /** A transient failure retries with the policy's backoff until `maxAttempts`; `permanent` goes straight to dead. */
  fail(
    shopId: string,
    event: { id: string; attempts: number },
    error: string,
    opts: { policy: RetryPolicy; permanent?: boolean; retryAfterSeconds?: number },
  ): Promise<FailOutcome>;
  purge(days?: number): Promise<number>;
}

export function createOutbox(deps: {
  tx: TxRunner;
  repo: OutboxRepo;
  random?: () => number;
}): Outbox {
  const { tx, repo } = deps;
  return {
    enqueue(q, input) {
      const parsed = eventInputSchema.safeParse(input);
      if (!parsed.success) {
        // Name the fields, never the values: a refused payload may be exactly the text that must not be stored.
        const fields = [
          ...new Set(parsed.error.issues.map((i) => i.path.join(".") || "(root)")),
        ].join(", ");
        throw new OutboxInputError(`outbox event refused: check ${fields}`);
      }
      return repo.enqueue(q, input);
    },

    claim: (o = {}) =>
      tx.inJobTx(null, (q) =>
        repo.claim(q, {
          limit: o.limit ?? 20,
          perShop: o.perShop ?? OUTBOX_PER_SHOP_DEFAULT,
          leaseSeconds: o.leaseSeconds ?? 360,
          maxAttempts: o.maxAttempts ?? CLAIM_MAX_ATTEMPTS,
          excludeTypes: o.excludeTypes ?? [],
        }),
      ),

    read: (shopId, id) => tx.inJobTx(shopId, (q) => repo.get(q, id)),

    complete: (shopId, id) => tx.inJobTx(shopId, (q) => repo.complete(q, id)),

    fail: (shopId, event, error, opts) =>
      tx.inJobTx(shopId, (q) => {
        const wait =
          opts.retryAfterSeconds !== undefined
            ? Math.min(86_400, Math.max(0, Math.round(opts.retryAfterSeconds)))
            : retryDelaySeconds(opts.policy, event.attempts, deps.random);
        return repo.fail(
          q,
          event.id,
          error.slice(0, 500),
          wait,
          opts.permanent === true,
          opts.policy.maxAttempts,
        );
      }),

    purge: (days = OUTBOX_RETENTION_DAYS) => tx.inJobTx(null, (q) => repo.purge(q, days)),
  };
}
