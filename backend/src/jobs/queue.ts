/**
 * The only thing the rest of the code knows about the job queue. pg-boss sits behind this interface (pg-boss-queue.ts is the one file
 * that imports it), so a change of the library, or a fake in a test, touches one place.
 */
export type JobData = Record<string, string | number | boolean | null>;

export interface QueuedJob {
  id: string;
  data: unknown;
}

export interface SendOptions {
  /** Two sends with the same key while the first job is waiting or running create one job (a hint; correctness never depends on it). */
  singletonKey?: string;
  /** Not before this many seconds from now. */
  startAfterSeconds?: number;
  /** Seconds before the queue gives up on the running job. Default: the queue's own value. */
  expireInSeconds?: number;
}

export interface JobQueue {
  start(): Promise<void>;
  /** Waits for running jobs up to `timeoutMs`, then returns. */
  stop(opts?: { timeoutMs?: number }): Promise<void>;
  /** Creates the queue if it does not exist. A queue never retries on its own: the row (or the next cron tick) owns the retry. */
  ensureQueue(def: { name: string; expireInSeconds: number }): Promise<void>;
  /** Returns the job id, or null when the singleton key matched a job that already exists. */
  send(queue: string, data: JobData, opts?: SendOptions): Promise<string | null>;
  /** Starts `concurrency` workers that run the handler one job at a time each. A handler that throws fails the job. */
  work(
    queue: string,
    opts: { concurrency: number },
    handler: (job: QueuedJob) => Promise<void>,
  ): Promise<void>;
  /** Runs `queue` on a cron schedule (UTC). The schedule is stored once; several workers do not multiply it. */
  schedule(queue: string, cron: string): Promise<void>;
  /** Jobs waiting in the queue (not yet running). Used for backpressure. */
  depth(queue: string): Promise<number>;
}
