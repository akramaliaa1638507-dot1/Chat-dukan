import type { Queryable } from "../../db/pool.js";
import type { BookingAttemptStatus } from "../../logistics/recovery.js";

/** SQL of the courier booking tables (migration 65). Every call runs inside a job transaction (actor `system`, one shop). */
export type JobStatus = "queued" | "booking" | "booked" | "held" | "failed" | "cancelled";

export interface Job {
  id: string;
  courierKey: string;
  status: JobStatus;
  attemptsMade: number;
  maxAttempts: number;
}

export interface Attempt {
  id: string;
  ourReference: string;
  status: BookingAttemptStatus;
  sentAt: Date | null;
}

export interface CourierBookingRepo {
  /** Opens a job for a courier delivery. Returns the live job that already exists, if there is one. */
  openJob(q: Queryable, shopId: string, deliveryId: string, courierKey: string, maxAttempts: number): Promise<Job>;
  /** Reads the job and locks it until the transaction ends. */
  lockJob(q: Queryable, shopId: string, jobId: string): Promise<Job | null>;
  setJob(q: Queryable, shopId: string, jobId: string, status: JobStatus, extra?: { holdReason?: string; bookingRef?: string }): Promise<void>;
  addAttempt(q: Queryable, shopId: string, job: Job, attemptNo: number, ourReference: string): Promise<string>;
  openAttempt(q: Queryable, shopId: string, jobId: string): Promise<Attempt | null>;
  moveAttempt(q: Queryable, shopId: string, attemptId: string, status: BookingAttemptStatus, facts?: { bookingId?: string; errorCode?: string; note?: string }): Promise<void>;
}

interface JobRow {
  id: string;
  courier_key: string;
  status: JobStatus;
  attempts_made: number;
  max_attempts: number;
}

const toJob = (r: JobRow): Job => ({ id: r.id, courierKey: r.courier_key, status: r.status, attemptsMade: r.attempts_made, maxAttempts: r.max_attempts });

export const pgCourierBookingRepo: CourierBookingRepo = {
  async openJob(q, shopId, deliveryId, courierKey, maxAttempts) {
    const made = await q.query<JobRow>(
      `insert into public.delivery_jobs (shop_id, delivery_id, courier_key, max_attempts) values ($1, $2, $3, $4)
       on conflict (shop_id, delivery_id) where status in ('queued', 'booking', 'booked', 'held') do nothing
       returning id, courier_key, status, attempts_made, max_attempts`,
      [shopId, deliveryId, courierKey, maxAttempts],
    );
    if (made.rows[0]) return toJob(made.rows[0]);
    const live = await q.query<JobRow>(
      `select id, courier_key, status, attempts_made, max_attempts from public.delivery_jobs
        where shop_id = $1 and delivery_id = $2 and status in ('queued', 'booking', 'booked', 'held')`,
      [shopId, deliveryId],
    );
    if (!live.rows[0]) throw new Error("courier job could not be opened");
    return toJob(live.rows[0]);
  },
  async lockJob(q, shopId, jobId) {
    const { rows } = await q.query<JobRow>(
      "select id, courier_key, status, attempts_made, max_attempts from public.delivery_jobs where shop_id = $1 and id = $2 for update",
      [shopId, jobId],
    );
    return rows[0] ? toJob(rows[0]) : null;
  },
  async setJob(q, shopId, jobId, status, extra = {}) {
    await q.query("update public.delivery_jobs set status = $3, hold_reason = $4, booking_ref = coalesce($5, booking_ref) where shop_id = $1 and id = $2", [
      shopId,
      jobId,
      status,
      extra.holdReason ?? null,
      extra.bookingRef ?? null,
    ]);
  },
  async addAttempt(q, shopId, job, attemptNo, ourReference) {
    const { rows } = await q.query<{ id: string }>(
      "insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ($1, $2, $3, $4, $5) returning id",
      [shopId, job.id, attemptNo, job.courierKey, ourReference],
    );
    if (!rows[0]) throw new Error("booking attempt was not stored");
    return rows[0].id;
  },
  async openAttempt(q, shopId, jobId) {
    const { rows } = await q.query<{ id: string; our_reference: string; status: BookingAttemptStatus; sent_at: Date | null }>(
      "select id, our_reference, status, sent_at from public.booking_attempts where shop_id = $1 and job_id = $2 and status in ('pending', 'sent', 'uncertain')",
      [shopId, jobId],
    );
    const r = rows[0];
    return r ? { id: r.id, ourReference: r.our_reference, status: r.status, sentAt: r.sent_at } : null;
  },
  async moveAttempt(q, shopId, attemptId, status, facts = {}) {
    await q.query(
      "update public.booking_attempts set status = $3, provider_booking_id = coalesce($4, provider_booking_id), error_code = coalesce($5, error_code), note = coalesce($6, note) where shop_id = $1 and id = $2",
      [shopId, attemptId, status, facts.bookingId ?? null, facts.errorCode ?? null, facts.note ?? null],
    );
  },
};
