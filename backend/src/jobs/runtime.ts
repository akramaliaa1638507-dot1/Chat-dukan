import type { Logger } from "pino";
import type { TxRunner } from "../db/pool.js";
import type { WebhookInbox } from "../webhooks/inbox.js";
import { DEFAULT_RETRY } from "./backoff.js";
import { type QueueDef, QUEUES, scheduledJobDataSchema, rowJobDataSchema } from "./catalog.js";
import { type Dispatcher, type DispatcherOptions, createDispatcher } from "./dispatcher.js";
import { PermanentJobError, RetryLaterError, safeErrorMessage } from "./errors.js";
import type { MaintenanceRun } from "./maintenance.js";
import type { ShopRunning } from "./shop-running.js";
import type { Outbox } from "./outbox.js";
import type { JobContext, OutboxHandlerRegistry, WebhookHandlerRegistry } from "./registry.js";
import type { JobQueue, QueuedJob } from "./queue.js";

export interface JobRuntime {
  start(): Promise<void>;
  /** Stops leasing new rows, then waits for running jobs (up to `timeoutMs`). */
  stop(opts?: { timeoutMs?: number }): Promise<void>;
  /** The job of one outbox row. Exposed for tests; the queue calls it. */
  runOutboxJob(def: QueueDef, job: QueuedJob): Promise<void>;
  runWebhookJob(def: QueueDef, job: QueuedJob): Promise<void>;
  runScheduledJob(def: QueueDef, job: QueuedJob): Promise<void>;
}

export interface JobRuntimeDeps {
  tx: TxRunner;
  queue: JobQueue;
  outbox: Outbox;
  inbox: WebhookInbox;
  outboxHandlers: OutboxHandlerRegistry;
  webhookHandlers: WebhookHandlerRegistry;
  /** By queue name. A scheduled queue without a task is a startup error. */
  maintenance: Readonly<Record<string, MaintenanceRun>>;
  logger: Logger;
  aiBlocked: () => boolean;
  /** Phase 163: false for a closed or suspended shop; its events are dropped, not run. The worker always sets it (a guard test checks). */
  shopRunning?: ShopRunning;
  dispatcher?: Partial<DispatcherOptions>;
}

/**
 * The worker's engine: creates the queues, starts the workers and the cron schedules, runs the dispatcher, and turns one job into one
 * handler call inside the right shop. What a job may do is decided here, not in the handler:
 *  - the shop is the shop of the row the database leased; job data that names another shop finds no row (row level security);
 *  - a row that is no longer leased is left alone (a stale or duplicate job);
 *  - the outcome is written to the ROW (complete, failed with backoff, or dead) and never thrown to pg-boss, so the row stays the
 *    one owner of attempts; only a database failure while writing the outcome is thrown (then the lease runs out and the row retries).
 */
export function createJobRuntime(deps: JobRuntimeDeps): JobRuntime {
  const { tx, queue, outbox, inbox, logger } = deps;
  const shutdown = new AbortController();
  let dispatcher: Dispatcher | null = null;

  for (const def of QUEUES.filter((q) => q.source === "schedule")) {
    if (!deps.maintenance[def.name])
      throw new Error(`scheduled queue ${def.name} has no maintenance task`);
  }

  const signalFor = (def: QueueDef): AbortSignal =>
    AbortSignal.any([shutdown.signal, AbortSignal.timeout(def.timeoutSeconds * 1000)]);

  function baseContext(def: QueueDef, shopId: string, eventId: string): JobContext {
    return {
      shopId,
      inTx: (fn) => tx.inJobTx(shopId, fn),
      outbox: { enqueue: (q, input) => outbox.enqueue(q, input) },
      signal: signalFor(def),
      logger: logger.child({ job: def.name, eventId, shopId }),
    };
  }

  async function runOutboxJob(def: QueueDef, job: QueuedJob): Promise<void> {
    const parsed = rowJobDataSchema.safeParse(job.data);
    if (!parsed.success) throw new Error(`job data of ${def.name} is not { eventId, shopId }`);
    const { eventId, shopId } = parsed.data;

    const row = await outbox.read(shopId, eventId);
    if (!row) {
      logger.warn({ job: def.name, eventId }, "outbox row not found for this shop; nothing to do");
      return;
    }
    if (row.status !== "processing") {
      logger.info(
        { job: def.name, eventId, status: row.status },
        "outbox row is not leased; skipping a stale or duplicate job",
      );
      return;
    }
    if (deps.shopRunning && !(await deps.shopRunning(shopId))) {
      logger.info(
        { job: def.name, eventId, shopId },
        "shop is not running (closed or suspended); the event is dropped",
      );
      await outbox.complete(shopId, eventId);
      return;
    }
    const entry = deps.outboxHandlers.get(row.eventType);
    if (!entry) {
      // Transient on purpose: during a rolling deploy a newer app can write an event type this worker does not know yet.
      await outbox.fail(shopId, row, `no handler registered for event type ${row.eventType}`, {
        policy: DEFAULT_RETRY,
      });
      return;
    }

    const ctx = {
      ...baseContext(def, shopId, eventId),
      event: {
        id: row.id,
        eventType: row.eventType,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        threadKey: row.threadKey,
        payload: row.payload,
        attempts: row.attempts,
      },
    };
    try {
      await entry.handler(ctx);
    } catch (err) {
      const permanent = err instanceof PermanentJobError;
      const stopping = shutdown.signal.aborted;
      const outcome = await outbox.fail(
        shopId,
        row,
        stopping ? "worker was stopping" : safeErrorMessage(err),
        {
          policy: entry.retry,
          permanent: permanent && !stopping,
          ...(stopping
            ? { retryAfterSeconds: 5 }
            : err instanceof RetryLaterError && err.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: err.retryAfterSeconds }
              : {}),
        },
      );
      const log = {
        job: def.name,
        eventId,
        shopId,
        eventType: row.eventType,
        attempts: row.attempts,
        outcome,
      };
      if (outcome === "dead") logger.error(log, "outbox event gave up and is a dead letter");
      else logger.warn({ ...log, err: safeErrorMessage(err) }, "outbox event failed");
      return;
    }
    if (!(await outbox.complete(shopId, eventId)))
      logger.warn(
        { job: def.name, eventId, shopId },
        "the lease was lost before the row could be completed",
      );
  }

  async function runWebhookJob(def: QueueDef, job: QueuedJob): Promise<void> {
    const parsed = rowJobDataSchema.safeParse(job.data);
    if (!parsed.success) throw new Error(`job data of ${def.name} is not { eventId, shopId }`);
    const { eventId, shopId } = parsed.data;

    const row = await inbox.read(shopId, eventId);
    if (!row) {
      logger.warn(
        { job: def.name, eventId },
        "webhook event not found for this shop; nothing to do",
      );
      return;
    }
    if (row.status !== "processing") {
      logger.info(
        { job: def.name, eventId, status: row.status },
        "webhook event is not leased; skipping a stale or duplicate job",
      );
      return;
    }
    if (deps.shopRunning && !(await deps.shopRunning(shopId))) {
      logger.info(
        { job: def.name, eventId, shopId },
        "shop is not running (closed or suspended); the webhook event is dropped",
      );
      await inbox.complete(eventId);
      return;
    }
    const handler = deps.webhookHandlers.get(row.providerKey);
    if (!handler) {
      await inbox.fail(row, `no handler registered for provider ${row.providerKey}`);
      return;
    }

    const ctx = {
      ...baseContext(def, shopId, eventId),
      event: {
        id: row.id,
        providerKey: row.providerKey,
        eventType: row.eventType,
        attempts: row.attempts,
      },
      payload: row.payload,
    };
    try {
      await handler(ctx);
    } catch (err) {
      const stopping = shutdown.signal.aborted;
      const outcome = await inbox.fail(
        row,
        stopping ? "worker was stopping" : safeErrorMessage(err),
        { permanent: err instanceof PermanentJobError && !stopping },
      );
      const log = {
        job: def.name,
        eventId,
        shopId,
        providerKey: row.providerKey,
        attempts: row.attempts,
        outcome,
      };
      if (outcome === "dead") logger.error(log, "webhook event gave up and is a dead letter");
      else logger.warn({ ...log, err: safeErrorMessage(err) }, "webhook event failed");
      return;
    }
    if (!(await inbox.complete(eventId)))
      logger.warn(
        { job: def.name, eventId, shopId },
        "the lease was lost before the event could be completed",
      );
  }

  async function runScheduledJob(def: QueueDef, job: QueuedJob): Promise<void> {
    if (!scheduledJobDataSchema.safeParse(job.data ?? {}).success)
      throw new Error(`job data of ${def.name} must be empty`);
    const run = deps.maintenance[def.name];
    if (!run) throw new Error(`no maintenance task for ${def.name}`);
    const started = Date.now();
    try {
      const summary = await run({
        signal: signalFor(def),
        logger: logger.child({ job: def.name }),
      });
      logger.info(
        { job: def.name, ms: Date.now() - started, ...summary },
        "scheduled job finished",
      );
    } catch (err) {
      // pg-boss records the failure; the next cron tick tries again (a scheduled queue has no retry of its own).
      logger.error(
        { job: def.name, ms: Date.now() - started, err: safeErrorMessage(err) },
        "scheduled job failed",
      );
      throw err;
    }
  }

  return {
    runOutboxJob,
    runWebhookJob,
    runScheduledJob,

    async start() {
      await queue.start();
      for (const def of QUEUES) {
        await queue.ensureQueue({ name: def.name, expireInSeconds: def.timeoutSeconds });
        const handler =
          def.source === "outbox"
            ? (j: QueuedJob) => runOutboxJob(def, j)
            : def.source === "webhook"
              ? (j: QueuedJob) => runWebhookJob(def, j)
              : (j: QueuedJob) => runScheduledJob(def, j);
        await queue.work(def.name, { concurrency: def.concurrency }, handler);
        if (def.source === "schedule" && def.cron) await queue.schedule(def.name, def.cron);
      }
      dispatcher = createDispatcher({
        outbox,
        inbox,
        queue,
        handlers: deps.outboxHandlers,
        logger,
        aiBlocked: deps.aiBlocked,
        ...(deps.dispatcher ? { options: deps.dispatcher } : {}),
      });
      dispatcher.start();
      logger.info({ queues: QUEUES.map((q) => q.name) }, "job runtime started");
    },

    async stop(opts = {}) {
      shutdown.abort();
      await dispatcher?.stop();
      await queue.stop(opts);
      logger.info("job runtime stopped");
    },
  };
}
