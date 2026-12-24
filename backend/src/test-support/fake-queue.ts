import type { JobData, JobQueue, QueuedJob, SendOptions } from "../jobs/queue.js";

export interface SentJob {
  id: string;
  queue: string;
  data: JobData;
  opts: SendOptions;
}

/**
 * A queue in memory for tests: it records what was sent and runs nothing by itself; a test calls `drain` to run the waiting jobs through
 * the registered handlers (one at a time, in order). A repeated singleton key while the first job still waits returns null, like pg-boss.
 */
export class FakeJobQueue implements JobQueue {
  started = false;
  stopped = false;
  readonly queues = new Map<string, { expireInSeconds: number }>();
  readonly sent: SentJob[] = [];
  readonly schedules = new Map<string, string>();
  readonly workers = new Map<
    string,
    { concurrency: number; handler: (job: QueuedJob) => Promise<void> }
  >();
  failSend: Error | null = null;
  waitingOverride: number | null = null;
  private pending: SentJob[] = [];
  private seq = 0;

  start(): Promise<void> {
    this.started = true;
    return Promise.resolve();
  }
  stop(): Promise<void> {
    this.stopped = true;
    return Promise.resolve();
  }
  ensureQueue(def: { name: string; expireInSeconds: number }): Promise<void> {
    this.queues.set(def.name, { expireInSeconds: def.expireInSeconds });
    return Promise.resolve();
  }
  send(queue: string, data: JobData, opts: SendOptions = {}): Promise<string | null> {
    if (this.failSend) return Promise.reject(this.failSend);
    if (
      opts.singletonKey !== undefined &&
      this.pending.some((j) => j.queue === queue && j.opts.singletonKey === opts.singletonKey)
    )
      return Promise.resolve(null);
    this.seq += 1;
    const job: SentJob = { id: `job-${this.seq}`, queue, data, opts };
    this.sent.push(job);
    this.pending.push(job);
    return Promise.resolve(job.id);
  }
  work(
    queue: string,
    opts: { concurrency: number },
    handler: (job: QueuedJob) => Promise<void>,
  ): Promise<void> {
    this.workers.set(queue, { concurrency: opts.concurrency, handler });
    return Promise.resolve();
  }
  schedule(queue: string, cron: string): Promise<void> {
    this.schedules.set(queue, cron);
    return Promise.resolve();
  }
  depth(queue: string): Promise<number> {
    return Promise.resolve(
      this.waitingOverride ?? this.pending.filter((j) => j.queue === queue).length,
    );
  }

  /** Runs every waiting job. A handler that throws fails that job only (like pg-boss with no retry). Returns the errors. */
  async drain(): Promise<Error[]> {
    const errors: Error[] = [];
    while (this.pending.length > 0) {
      const job = this.pending.shift() as SentJob;
      const w = this.workers.get(job.queue);
      if (!w) continue;
      try {
        await w.handler({ id: job.id, data: job.data });
      } catch (err) {
        errors.push(err instanceof Error ? err : new Error(String(err)));
      }
    }
    return errors;
  }
}
