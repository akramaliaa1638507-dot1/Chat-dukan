import PgBoss from "pg-boss";
import type { Logger } from "pino";
import type { JobData, JobQueue, QueuedJob, SendOptions } from "./queue.js";

export const PGBOSS_SCHEMA = "pgboss";

/**
 * The pg-boss adapter. Written against pg-boss 10 from its documented API and NOT run (owner testing policy): when the package is
 * installed, check the calls below against the installed version (createQueue, send, work, schedule, getQueueSize, stop). Nothing
 * else in the code base imports pg-boss (a guard test checks that).
 *
 * Connection: pg-boss needs a normal (session) connection and the right to create its tables in schema `pgboss`: use the worker role
 * (app_worker, migration 16 grants it that schema) on the DIRECT Supabase connection, not on the transaction pooler.
 * Where the library has a setting that decides behaviour, the choice is made here and written down:
 *  - retryLimit 0 on every queue and send: a row owns its attempts (migration 16 header); a scheduled job is retried by its next tick;
 *  - `max: 4` connections: pg-boss only polls and updates job rows, the handlers use the application pool;
 *  - maintenance (`supervise`) and cron (`schedule`) stay on: expiry of hung jobs and the schedules need them.
 */
export function createPgBossQueue(opts: {
  connectionString: string;
  logger: Logger;
  applicationName?: string;
}): JobQueue {
  const boss = new PgBoss({
    connectionString: opts.connectionString,
    schema: PGBOSS_SCHEMA,
    max: 4,
    application_name: opts.applicationName ?? "chatdukan-worker",
    supervise: true,
    schedule: true,
  });
  // pg-boss 10 takes only policy and deadLetter at createQueue: the expiry of each queue is kept here and given to every send and schedule.
  const expireByQueue = new Map<string, number>();
  boss.on("error", (err: unknown) =>
    opts.logger.error(
      { err: err instanceof Error ? { name: err.name, message: err.message } : String(err) },
      "pg-boss error",
    ),
  );

  return {
    async start() {
      await boss.start();
    },

    async stop(o = {}) {
      await boss.stop({ graceful: true, timeout: o.timeoutMs ?? 30_000 });
    },

    async ensureQueue(def) {
      await boss.createQueue(def.name);
      expireByQueue.set(def.name, def.expireInSeconds);
    },

    async send(queue: string, data: JobData, o: SendOptions = {}) {
      const expire = o.expireInSeconds ?? expireByQueue.get(queue);
      const id = await boss.send(queue, data, {
        retryLimit: 0,
        ...(o.singletonKey !== undefined ? { singletonKey: o.singletonKey } : {}),
        ...(o.startAfterSeconds !== undefined ? { startAfter: o.startAfterSeconds } : {}),
        ...(expire !== undefined ? { expireInSeconds: expire } : {}),
      });
      return id ?? null;
    },

    async work(queue, o, handler) {
      // One worker handles one job at a time; `concurrency` workers on the same queue run side by side. This does not depend on a
      // concurrency option that differs between pg-boss versions.
      for (let i = 0; i < o.concurrency; i += 1) {
        await boss.work(
          queue,
          { batchSize: 1, pollingIntervalSeconds: 1 },
          async (jobs: unknown) => {
            const list = (Array.isArray(jobs) ? jobs : [jobs]) as { id: string; data: unknown }[];
            for (const job of list) {
              const queued: QueuedJob = { id: job.id, data: job.data };
              await handler(queued);
            }
          },
        );
      }
    },

    async schedule(queue, cron) {
      const expire = expireByQueue.get(queue);
      await boss.schedule(
        queue,
        cron,
        {},
        { tz: "UTC", retryLimit: 0, ...(expire !== undefined ? { expireInSeconds: expire } : {}) },
      );
    },

    async depth(queue) {
      return Number(await boss.getQueueSize(queue));
    },
  };
}
