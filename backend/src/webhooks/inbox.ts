import type { TxRunner } from "../db/pool.js";
import type { ClaimedEvent, FailOutcome, WebhookEventRow, WebhookInboxRepo } from "./repo.js";

export const WEBHOOK_MAX_ATTEMPTS = 10;
export const WEBHOOK_LEASE_SECONDS = 120;
export const WEBHOOK_PAYLOAD_DAYS = 90;
const BACKOFF_BASE_SECONDS = 15;
const BACKOFF_CAP_SECONDS = 6 * 60 * 60;

/**
 * Seconds to wait before attempt number `attempts + 1`: 15 s, 30 s, 60 s ... doubling up to 6 hours, plus up to 20% random jitter so
 * a batch of failures does not come back all at once. `random` is injectable for tests.
 */
export function backoffSeconds(attempts: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_CAP_SECONDS, BACKOFF_BASE_SECONDS * 2 ** Math.max(0, attempts - 1));
  return Math.min(86_400, Math.round(exp * (1 + 0.2 * random())));
}

/**
 * The processing side of the inbox. The worker of phase 18 calls these; no HTTP route reaches them. Claiming sees resolved events of
 * every shop (a narrow database function, worker role only); the work on each event then runs in a transaction of that event's shop.
 */
export interface WebhookInbox {
  claim(limit?: number): Promise<ClaimedEvent[]>;
  /** For the job that runs one event (phase 18): reads it inside a transaction of ITS shop, so no other shop's event can be read. */
  read(shopId: string, id: string): Promise<WebhookEventRow | null>;
  complete(id: string): Promise<boolean>;
  /** `permanent` is for an event that can never succeed (it goes straight to dead). A transient failure retries with backoff until the attempts run out. */
  fail(
    event: Pick<ClaimedEvent, "id" | "attempts">,
    error: string,
    opts?: { permanent?: boolean },
  ): Promise<FailOutcome>;
  /** Blanks raw payloads of finished events older than the retention period. */
  purgePayloads(days?: number): Promise<number>;
}

export function createWebhookInbox(deps: {
  tx: TxRunner;
  repo: WebhookInboxRepo;
  random?: () => number;
}): WebhookInbox {
  const { tx, repo } = deps;
  return {
    claim: (limit = 20) =>
      tx.inJobTx(null, (q) => repo.claim(q, limit, WEBHOOK_LEASE_SECONDS, WEBHOOK_MAX_ATTEMPTS)),
    read: (shopId, id) => tx.inJobTx(shopId, (q) => repo.get(q, id)),
    complete: (id) => tx.inJobTx(null, (q) => repo.complete(q, id)),
    fail: (event, error, opts = {}) =>
      tx.inJobTx(null, (q) =>
        repo.fail(
          q,
          event.id,
          error.slice(0, 500),
          backoffSeconds(event.attempts, deps.random),
          opts.permanent === true,
          WEBHOOK_MAX_ATTEMPTS,
        ),
      ),
    purgePayloads: (days = WEBHOOK_PAYLOAD_DAYS) =>
      tx.inJobTx(null, (q) => repo.purgePayloads(q, days)),
  };
}
