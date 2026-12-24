import { z } from "zod";
import type { Queryable, TxRunner } from "../db/pool.js";

export type DeadLetterSource = "outbox" | "webhook";
export const deadLetterSourceSchema = z.enum(["outbox", "webhook"]);

/** One thing that gave up. Ids, a kind, a count and the short error: never a payload. */
export interface DeadLetter {
  source: DeadLetterSource;
  id: string;
  shopId: string;
  /** The outbox event type, or "provider:event type" for a webhook event. */
  kind: string;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
}

export interface QueueStat {
  source: DeadLetterSource;
  status: string;
  count: number;
  /** Age of the oldest waiting item (or the oldest item for running and dead rows). */
  oldestAgeSeconds: number;
}

export interface DeadLetterRepo {
  list(q: Queryable, limit: number, before: Date | null): Promise<DeadLetter[]>;
  replay(q: Queryable, source: DeadLetterSource, id: string): Promise<boolean>;
  stats(q: Queryable): Promise<QueueStat[]>;
}

export const pgDeadLetterRepo: DeadLetterRepo = {
  async list(q, limit, before) {
    const { rows } = await q.query<{
      source: DeadLetterSource;
      id: string;
      shop_id: string;
      kind: string;
      attempts: number;
      last_error: string | null;
      created_at: Date;
    }>(
      "select source, id, shop_id, kind, attempts, last_error, created_at from private.list_dead_letters($1, $2)",
      [limit, before],
    );
    return rows.map((r) => ({
      source: r.source,
      id: r.id,
      shopId: r.shop_id,
      kind: r.kind,
      attempts: Number(r.attempts),
      lastError: r.last_error,
      createdAt: new Date(r.created_at),
    }));
  },

  async replay(q, source, id) {
    const { rows } = await q.query<{ ok: boolean }>(
      "select private.replay_dead_letter($1, $2) as ok",
      [source, id],
    );
    return rows[0]?.ok === true;
  },

  async stats(q) {
    const { rows } = await q.query<{
      source: DeadLetterSource;
      status: string;
      n: string | number;
      oldest_age_seconds: number | null;
    }>("select source, status, n, oldest_age_seconds from private.queue_stats()");
    return rows.map((r) => ({
      source: r.source,
      status: r.status,
      count: Number(r.n),
      oldestAgeSeconds: Number(r.oldest_age_seconds ?? 0),
    }));
  },
};

export interface DeadLetterPage {
  items: DeadLetter[];
  /** Pass as `before` to get the next page; null when this was the last one. */
  nextBefore: Date | null;
}

/**
 * The dead-letter list and the deliberate replay (docs/02 section 6 item 6). Nothing in the shop API reaches this: the admin phases (51
 * and 52) put it behind staff sign-in with a second factor, and MUST write an audit row for every replay (who, what, when).
 * Both functions read across shops, so they run in a transaction with no shop.
 */
export interface DeadLetterService {
  list(opts?: { limit?: number; before?: Date | null }): Promise<DeadLetterPage>;
  replay(source: DeadLetterSource, id: string): Promise<boolean>;
  stats(): Promise<QueueStat[]>;
}

export function createDeadLetterService(deps: {
  tx: TxRunner;
  repo: DeadLetterRepo;
}): DeadLetterService {
  const { tx, repo } = deps;
  return {
    async list(opts = {}) {
      const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
      const items = await tx.inJobTx(null, (q) => repo.list(q, limit, opts.before ?? null));
      const last = items[items.length - 1];
      return { items, nextBefore: items.length === limit && last ? last.createdAt : null };
    },
    replay: async (source, id) => {
      deadLetterSourceSchema.parse(source);
      z.string().uuid().parse(id);
      return tx.inJobTx(null, (q) => repo.replay(q, source, id));
    },
    stats: () => tx.inJobTx(null, (q) => repo.stats(q)),
  };
}
