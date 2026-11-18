import type { Logger } from "pino";
import type { WebhookInbox } from "../webhooks/inbox.js";
import { DEFAULT_RETRY } from "./backoff.js";
import { CLAIM_MAX_ATTEMPTS, QUEUE, QUEUES, leaseSecondsFor, queueDef } from "./catalog.js";
import { safeErrorMessage } from "./errors.js";
import type { Outbox } from "./outbox.js";
import type { JobQueue } from "./queue.js";
import type { OutboxHandlerRegistry } from "./registry.js";

export interface DispatcherOptions {
  /** Rows leased per round and per source. */
  batch: number;
  /** Rows of one shop in flight at once (the fairness cap). */
  perShop: number;
  /** No new rows are leased while this many jobs wait in the queues: the rows stay in the database and nothing is lost (backpressure). */
  maxQueued: number;
  /** Pause after a round that found nothing, and after a round that found something. */
  idleMs: number;
  busyMs: number;
}

export const DEFAULT_DISPATCHER_OPTIONS: DispatcherOptions = {
  batch: 20,
  perShop: 3,
  maxQueued: 200,
  idleMs: 2000,
  busyMs: 200,
};

export interface DispatchResult {
  outbox: number;
  webhook: number;
  /** Rows whose job could not be sent; each was marked failed and will be tried again. */
  sendFailed: number;
  backpressure: boolean;
}

export interface Dispatcher {
  dispatchOnce(): Promise<DispatchResult>;
  start(): void;
  stop(): Promise<void>;
}

const OUTBOX_QUEUES = QUEUES.filter((q) => q.source === "outbox");
/** One lease for every outbox row: long enough for the slowest outbox queue (its job timeout plus the margin). */
export const OUTBOX_LEASE_SECONDS = Math.max(...OUTBOX_QUEUES.map(leaseSecondsFor));

/**
 * Moves due rows into the job queue (docs/02 section 6 item 2). The row is the source of truth: it is leased first (a lease is a promise
 * to run it within the lease time), and one job per row is sent. If the process dies after leasing, the lease runs out and the row
 * is leased again; if it dies after sending, the job runs and the stale lease changes nothing, because every effect is idempotent and
 * finishing a row needs the lease to be still valid. The job data is `{ eventId, shopId }` and nothing else.
 */
export function createDispatcher(deps: {
  outbox: Outbox;
  inbox: WebhookInbox;
  queue: JobQueue;
  handlers: OutboxHandlerRegistry;
  logger: Logger;
  /** True while the emergency AI switch (AI_DISABLED_SCOPES) holds back shop AI work. Read on every round. */
  aiBlocked: () => boolean;
  options?: Partial<DispatcherOptions>;
}): Dispatcher {
  const o: DispatcherOptions = { ...DEFAULT_DISPATCHER_OPTIONS, ...deps.options };
  const { outbox, inbox, queue, handlers, logger } = deps;
  let running = false;
  let loop: Promise<void> | null = null;
  let wake: (() => void) | null = null;

  async function waiting(): Promise<number> {
    let total = 0;
    for (const q of QUEUES.filter((x) => x.source !== "schedule"))
      total += await queue.depth(q.name);
    return total;
  }

  async function dispatchOnce(): Promise<DispatchResult> {
    const result: DispatchResult = { outbox: 0, webhook: 0, sendFailed: 0, backpressure: false };
    if ((await waiting()) >= o.maxQueued) {
      result.backpressure = true;
      return result;
    }

    const claimed = await outbox.claim({
      limit: o.batch,
      perShop: o.perShop,
      leaseSeconds: OUTBOX_LEASE_SECONDS,
      maxAttempts: CLAIM_MAX_ATTEMPTS,
      excludeTypes: deps.aiBlocked() ? handlers.aiEventTypes() : [],
    });
    for (const row of claimed) {
      const name = handlers.get(row.eventType)?.queue ?? QUEUE.outboxDeliver;
      const def = queueDef(name);
      try {
        await queue.send(
          name,
          { eventId: row.id, shopId: row.shopId },
          {
            singletonKey: `row:${row.id}`,
            ...(def ? { expireInSeconds: def.timeoutSeconds } : {}),
          },
        );
        result.outbox += 1;
      } catch (err) {
        result.sendFailed += 1;
        logger.error(
          { eventId: row.id, shopId: row.shopId, err: safeErrorMessage(err) },
          "could not send the job of an outbox row; it will be tried again",
        );
        await outbox.fail(row.shopId, row, `enqueue failed: ${safeErrorMessage(err)}`, {
          policy: DEFAULT_RETRY,
        });
      }
    }

    const events = await inbox.claim(o.batch);
    for (const ev of events) {
      try {
        await queue.send(
          QUEUE.webhookProcess,
          { eventId: ev.id, shopId: ev.shop_id },
          {
            singletonKey: `row:${ev.id}`,
            expireInSeconds: queueDef(QUEUE.webhookProcess)?.timeoutSeconds ?? 60,
          },
        );
        result.webhook += 1;
      } catch (err) {
        result.sendFailed += 1;
        logger.error(
          { eventId: ev.id, shopId: ev.shop_id, err: safeErrorMessage(err) },
          "could not send the job of a webhook event; it will be tried again",
        );
        await inbox.fail(ev, `enqueue failed: ${safeErrorMessage(err)}`);
      }
    }
    return result;
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(t);
        resolve();
      };
    });
  }

  return {
    dispatchOnce,

    start() {
      if (running) return;
      running = true;
      loop = (async () => {
        while (running) {
          let busy = false;
          try {
            const r = await dispatchOnce();
            busy = r.outbox + r.webhook > 0;
          } catch (err) {
            // A database or queue outage: log and wait, never crash the worker. Rows are safe in the database.
            logger.error({ err: safeErrorMessage(err) }, "dispatch round failed");
          }
          if (running) await sleep(busy ? o.busyMs : o.idleMs);
        }
      })();
    },

    async stop() {
      running = false;
      wake?.();
      await loop;
      loop = null;
    },
  };
}
