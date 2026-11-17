import type { Queryable } from "../db/pool.js";

export interface ResolvedAccount {
  integration_account_id: string;
  shop_id: string;
}

export interface AcceptInput {
  providerKey: string;
  dedupeKey: string;
  eventType: string;
  integrationAccountId: string | null;
  shopId: string | null;
  externalAccountId: string | null;
  bodySha256: string;
  payload: unknown;
  occurredAt: Date | null;
}

export interface AcceptResult {
  id: string;
  /** False when the event was already in the inbox (a retry or a replay): nothing was added. */
  inserted: boolean;
}

export interface ClaimedEvent {
  id: string;
  provider_key: string;
  shop_id: string;
  event_type: string;
  attempts: number;
}

export type FailOutcome = "failed" | "dead" | "ignored";

/** One event as a job handler reads it (phase 18). `payload` is `{}` when it was already blanked. */
export interface WebhookEventRow {
  id: string;
  providerKey: string;
  shopId: string;
  eventType: string;
  status: "accepted" | "processing" | "processed" | "failed" | "dead";
  attempts: number;
  payload: unknown;
}

/**
 * Storage of the inbox. Every method runs on the Queryable of a job transaction (no signed-in person) and calls one of the narrow
 * database functions of migration 15, never a table directly: those functions are the only way in and out (docs/01 section 29).
 */
export interface WebhookInboxRepo {
  /** Up to two rows. Exactly one means resolved; none or two means the event is stored unresolved. */
  resolveAccount(
    q: Queryable,
    providerKey: string,
    externalAccountId: string,
  ): Promise<ResolvedAccount[]>;
  accept(q: Queryable, input: AcceptInput): Promise<AcceptResult>;
  claim(
    q: Queryable,
    limit: number,
    leaseSeconds: number,
    maxAttempts: number,
  ): Promise<ClaimedEvent[]>;
  /** Reads one event of the shop of the transaction (row level security shows no other shop's rows). */
  get(q: Queryable, id: string): Promise<WebhookEventRow | null>;
  complete(q: Queryable, id: string): Promise<boolean>;
  fail(
    q: Queryable,
    id: string,
    error: string,
    retryAfterSeconds: number,
    permanent: boolean,
    maxAttempts: number,
  ): Promise<FailOutcome>;
  purgePayloads(q: Queryable, olderThanDays: number): Promise<number>;
}

export const pgWebhookInboxRepo: WebhookInboxRepo = {
  async resolveAccount(q, providerKey, externalAccountId) {
    const { rows } = await q.query<ResolvedAccount>(
      "select integration_account_id, shop_id from private.resolve_integration_account($1, $2)",
      [providerKey, externalAccountId],
    );
    return rows.map((r) => ({
      integration_account_id: r.integration_account_id,
      shop_id: r.shop_id,
    }));
  },

  async accept(q, i) {
    const { rows } = await q.query<{ event_id: string; inserted: boolean }>(
      "select event_id, inserted from private.accept_webhook_event($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)",
      [
        i.providerKey,
        i.dedupeKey,
        i.eventType,
        i.integrationAccountId,
        i.shopId,
        i.externalAccountId,
        i.bodySha256,
        JSON.stringify(i.payload ?? {}),
        i.occurredAt,
      ],
    );
    const r = rows[0];
    if (!r) throw new Error("webhook inbox returned no row");
    return { id: r.event_id, inserted: r.inserted };
  },

  async claim(q, limit, leaseSeconds, maxAttempts) {
    const { rows } = await q.query<ClaimedEvent>(
      "select event_id as id, provider_key, shop_id, event_type, attempts from private.claim_webhook_events($1, $2, $3)",
      [limit, leaseSeconds, maxAttempts],
    );
    return rows.map((r) => ({
      id: r.id,
      provider_key: r.provider_key,
      shop_id: r.shop_id,
      event_type: r.event_type,
      attempts: Number(r.attempts),
    }));
  },

  async get(q, id) {
    const { rows } = await q.query<{
      id: string;
      provider_key: string;
      shop_id: string;
      event_type: string;
      status: WebhookEventRow["status"];
      attempts: number;
      payload: unknown;
    }>(
      "select id, provider_key, shop_id, event_type, status, attempts, payload from private.webhook_events where id = $1",
      [id],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      providerKey: r.provider_key,
      shopId: r.shop_id,
      eventType: r.event_type,
      status: r.status,
      attempts: Number(r.attempts),
      payload: r.payload,
    };
  },

  async complete(q, id) {
    const { rows } = await q.query<{ ok: boolean }>(
      "select private.complete_webhook_event($1) as ok",
      [id],
    );
    return rows[0]?.ok === true;
  },

  async fail(q, id, error, retryAfterSeconds, permanent, maxAttempts) {
    const { rows } = await q.query<{ outcome: FailOutcome }>(
      "select private.fail_webhook_event($1, $2, $3, $4, $5) as outcome",
      [id, error, retryAfterSeconds, permanent, maxAttempts],
    );
    return rows[0]?.outcome ?? "ignored";
  },

  async purgePayloads(q, olderThanDays) {
    const { rows } = await q.query<{ n: number }>(
      "select private.purge_webhook_payloads($1) as n",
      [olderThanDays],
    );
    return Number(rows[0]?.n ?? 0);
  },
};
