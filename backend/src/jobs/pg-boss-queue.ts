import PgBoss from "pg-boss";
import type { Logger } from "pino";
import type { JobData, JobQueue, QueuedJob, SendOptions } from "./queue.js";

export const PGBOSS_SCHEMA = "pgboss";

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
      await boss.createQueue(def.name, {
        name: def.name,
        retryLimit: 0,
        expireInSeconds: def.expireInSeconds,
      });
    },

    async send(queue: string, data: JobData, o: SendOptions = {}) {
      const id = await boss.send(queue, data, {
        retryLimit: 0,
        ...(o.singletonKey !== undefined ? { singletonKey: o.singletonKey } : {}),
        ...(o.startAfterSeconds !== undefined ? { startAfter: o.startAfterSeconds } : {}),
        ...(o.expireInSeconds !== undefined ? { expireInSeconds: o.expireInSeconds } : {}),
      });
      return id ?? null;
    },

    async work(queue, o, handler) {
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
      await boss.schedule(queue, cron, {}, { tz: "UTC" });
    },

    async depth(queue) {
      return Number(await boss.getQueueSize(queue));
    },
  };
}
