import { describe, expect, it } from "vitest";
import { fakeCourier } from "../../couriers/fake-adapter.test-support.js";
import { CourierRegistry } from "../../couriers/registry.js";
import type { TxRunner } from "../../db/pool.js";
import { canMoveAttempt } from "../../logistics/recovery.js";
import { pgCourierBookingRepo } from "./repo.js";
import type { Attempt, CourierBookingRepo, Job, JobStatus } from "./repo.js";
import { createCourierBookingService } from "./service.js";

// The same job moves as the trigger of migration 65: an illegal move fails the test.
const JOB_NEXT: Record<JobStatus, JobStatus[]> = {
  queued: ["booking", "held", "cancelled"],
  booking: ["booked", "held", "failed", "queued"],
  booked: ["cancelled", "failed"],
  held: ["queued", "failed", "cancelled"],
  failed: [],
  cancelled: [],
};

function setup(options: Parameters<typeof fakeCourier>[0] = {}, maxAttempts = 2) {
  const courier = fakeCourier(options);
  const job: Job = { id: "66000000-0000-4000-8000-000000000001", courierKey: "fake", status: "queued", attemptsMade: 0, maxAttempts };
  const attempts: Attempt[] = [];
  const held: string[] = [];
  const repo: CourierBookingRepo = {
    openJob: async () => ({ ...job }),
    lockJob: async () => ({ ...job }),
    async setJob(_q, _s, _j, status, extra) {
      if (status !== job.status && !JOB_NEXT[job.status].includes(status)) throw new Error(`job move ${job.status} to ${status}`);
      job.status = status;
      if (extra?.holdReason) held.push(extra.holdReason);
    },
    async addAttempt(_q, _s, _job, attemptNo, ourReference) {
      if (attempts.some((a) => ["pending", "sent", "uncertain"].includes(a.status))) throw new Error("two open attempts");
      job.attemptsMade = attemptNo;
      attempts.push({ id: `a${attemptNo}`, ourReference, status: "pending", sentAt: null });
      return `a${attemptNo}`;
    },
    openAttempt: async () => {
      const a = attempts.find((x) => ["pending", "sent", "uncertain"].includes(x.status));
      return a ? { ...a } : null;
    },
    async moveAttempt(_q, _s, id, status) {
      const a = attempts.find((x) => x.id === id);
      if (!a || !canMoveAttempt(a.status, status)) throw new Error(`attempt move to ${status}`);
      a.status = status;
      if (status === "sent") a.sentAt = new Date(0);
    },
  };
  let inTx = false;
  const tx = {
    async inJobTx<T>(_shop: string | null, fn: (q: never) => Promise<T>): Promise<T> {
      inTx = true;
      try {
        return await fn(undefined as never);
      } finally {
        inTx = false;
      }
    },
  } as unknown as TxRunner;
  const create = courier.adapter.createShipment;
  courier.adapter.createShipment = (req, creds) => {
    if (inTx) throw new Error("courier called inside a transaction");
    return create(req, creds);
  };
  const service = createCourierBookingService({ tx, repo, couriers: new CourierRegistry().register(courier.adapter), timeoutMs: 20, now: () => 10_000_000 });
  const input = { shopId: "s", jobId: job.id, credentials: {}, allowAlternative: false, hasAlternative: false };
  const request = { pickup: { country: "PK", line: "a" }, dropoff: { country: "PK", line: "b" }, cod_amount_minor: 100, currency: "PKR" };
  return { service, courier, job, attempts, held, book: () => service.book({ ...input, request }), settle: () => service.settle(input), input };
}

describe("courier booking service", () => {
  it("books once", async () => {
    const t = setup();
    expect(await t.book()).toEqual({ done: true, action: "mark_booked" });
    expect(t.job.status).toBe("booked");
    expect(await t.book()).toEqual({ done: false, reason: "not_queued" });
    expect(t.courier.calls).toHaveLength(1);
  });

  it("a busy courier is tried again with a new reference, then held", async () => {
    const t = setup();
    t.courier.script.push("busy", "busy");
    await t.book();
    expect(t.job.status).toBe("queued");
    await t.book();
    expect(t.job.status).toBe("held");
    expect(new Set(t.courier.calls).size).toBe(2);
  });

  it("a final refusal fails the job only when another courier may be used", async () => {
    const t = setup();
    t.courier.script.push("refuse");
    await t.service.book({ ...t.input, allowAlternative: true, hasAlternative: true, request: { pickup: { country: "PK", line: "a" }, dropoff: { country: "PK", line: "b" }, cod_amount_minor: 0, currency: "PKR" } });
    expect(t.job.status).toBe("failed");
  });

  it("a timeout is not a failure: nothing is booked again, the lookup finds the booking", async () => {
    const t = setup();
    t.courier.script.push("timeout_booked");
    expect(await t.book()).toEqual({ done: true, action: "lookup_booking" });
    expect(t.job.status).toBe("booking");
    expect(await t.book()).toEqual({ done: false, reason: "not_queued" });
    expect(await t.settle()).toEqual({ done: true, action: "mark_booked" });
    expect(t.courier.booked.size).toBe(1);
  });

  it("after a lookup that finds nothing the job may be tried again", async () => {
    const t = setup();
    t.courier.script.push("hang");
    await t.book();
    expect(await t.settle()).toEqual({ done: true, action: "retry_same_provider_new_attempt" });
    expect(t.job.status).toBe("queued");
  });

  it("an empty answer, no lookup, or a failed lookup never leads to a second booking", async () => {
    const noLookup = setup({ lookup: false, idempotent: true });
    noLookup.courier.script.push("bad_answer");
    await noLookup.book();
    expect(noLookup.job.status).toBe("held");
    const down = setup({ lookupFails: true });
    down.courier.script.push("timeout_lost");
    await down.book();
    await down.settle();
    expect(down.job.status).toBe("held");
    expect(down.attempts[0]?.status).toBe("uncertain");
  });
});

describe("courier booking repo", () => {
  it("opening a job twice reads the live one, and every statement is limited to the shop", async () => {
    const seen: string[] = [];
    const row = { id: "j", courier_key: "fake", status: "queued", attempts_made: 0, max_attempts: 2 };
    const q = {
      async query(text: string, values?: unknown[]) {
        seen.push(`${values?.[0]}:${text.includes("shop_id")}`);
        return { rows: (text.startsWith("insert") ? [] : [row]) as never[], rowCount: 0 };
      },
    };
    expect((await pgCourierBookingRepo.openJob(q, "s", "d", "fake", 2)).id).toBe("j");
    expect(seen).toEqual(["s:true", "s:true"]);
  });
});
