import { describe, expect, it } from "vitest";
import { fakeCourier } from "../../couriers/fake-adapter.test-support.js";
import { CourierRegistry } from "../../couriers/registry.js";
import type { TxRunner } from "../../db/pool.js";
import { courierBookingHandlers } from "./handlers.js";
import type { CourierBookingReads } from "./reads.js";
import type { Attempt, CourierBookingRepo, JobStatus } from "./repo.js";

const SHOP = "11000000-0000-4000-8000-000000000001";
const DELIVERY = "22000000-0000-4000-8000-000000000001";
const JOB = "66000000-0000-4000-8000-000000000001";

function setup(options: Parameters<typeof fakeCourier>[0] = {}) {
  const courier = fakeCourier(options);
  const job = { id: JOB, courierKey: "fake", status: "queued" as JobStatus, attemptsMade: 0, maxAttempts: 2 };
  const delivery = { status: "requested" };
  const config: Record<string, unknown> = { pickup: { country: "PK", line: "Shop street" } };
  const attempts: Attempt[] = [];
  const events: { type: string; key: string }[] = [];
  const held: string[] = [];
  const repo: CourierBookingRepo = {
    openJob: async () => ({ ...job }),
    lockJob: async () => ({ ...job }),
    async setJob(_q, _s, _j, status, extra) {
      job.status = status;
      if (extra?.holdReason) held.push(extra.holdReason);
    },
    async addAttempt(_q, _s, _job, attemptNo, ourReference) {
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
      if (a) a.status = status;
    },
  };
  const reads: CourierBookingReads = {
    bookingRef: async () => "B1",
    delivery: async () => ({ method: "courier", status: delivery.status, courierKey: "fake", maxAttempts: 2 }),
    job: async () => ({ status: job.status, deliveryId: DELIVERY, courierKey: "fake", attemptsMade: job.attemptsMade, deliveryStatus: delivery.status }),
    shipment: async () => ({ codAmountMinor: 500, currency: "PKR", address: { country_code: "PK", city: "Lahore", line1: "House 1" }, customer: { name: "A" }, courierEnabled: true, integrationAccountId: null, config }),
  };
  const tx = { inJobTx: async (_s: string, fn: (q: never) => Promise<unknown>) => fn(undefined as never) } as unknown as TxRunner;
  const handlers = courierBookingHandlers({
    tx,
    repo,
    reads,
    couriers: new CourierRegistry().register(courier.adapter),
    deliveries: {
      courierReport: async () => {
        delivery.status = "assigned";
        return { delivery: undefined as never, applied: true };
      },
    },
    credentials: null,
  });
  const run = async (type: string, payload: Record<string, string>) => {
    const entry = handlers.find((h) => h.eventType === type);
    await entry?.handler({
      shopId: SHOP,
      inTx: (fn: (q: never) => Promise<unknown>) => fn(undefined as never),
      outbox: {
        enqueue: async (_q: unknown, i: { eventType: string; idempotencyKey: string }) => {
          events.push({ type: i.eventType, key: i.idempotencyKey });
          return { id: "e", inserted: true };
        },
      },
      signal: new AbortController().signal,
      logger: { error: () => undefined },
      event: { payload },
    } as never);
  };
  return { courier, job, delivery, config, attempts, events, held, run };
}

describe("courier booking worker", () => {
  it("dispatch opens a job and asks for one booking", async () => {
    const t = setup();
    await t.run("courier.dispatch", { delivery_id: DELIVERY });
    expect(t.events).toEqual([{ type: "courier.book", key: `courier.book:${JOB}:0` }]);
  });

  it("a booking assigns the delivery, and a repeated event does not book again", async () => {
    const t = setup();
    await t.run("courier.book", { job_id: JOB });
    expect(t.job.status).toBe("booked");
    expect(t.delivery.status).toBe("assigned");
    await t.run("courier.book", { job_id: JOB });
    expect(t.courier.calls).toHaveLength(1);
  });

  it("a timeout asks for a settle, and the settle finds the booking", async () => {
    const t = setup();
    t.courier.script.push("timeout_booked");
    await t.run("courier.book", { job_id: JOB });
    expect(t.events.map((e) => e.type)).toEqual(["courier.settle"]);
    await t.run("courier.settle", { job_id: JOB });
    expect(t.job.status).toBe("booked");
    expect(t.delivery.status).toBe("assigned");
    expect(t.courier.booked.size).toBe(1);
  });

  it("a busy courier gets one more booking event", async () => {
    const t = setup();
    t.courier.script.push("busy");
    await t.run("courier.book", { job_id: JOB });
    expect(t.events).toEqual([{ type: "courier.book", key: `courier.book:${JOB}:1` }]);
  });

  it("without a pickup address nothing is sent to the courier", async () => {
    const t = setup();
    delete t.config["pickup"];
    await t.run("courier.book", { job_id: JOB });
    expect(t.job.status).toBe("held");
    expect(t.held[0]).toContain("pickup");
    expect(t.courier.calls).toHaveLength(0);
  });

  it("a cancelled delivery is never booked", async () => {
    const t = setup();
    t.delivery.status = "cancelled";
    await t.run("courier.book", { job_id: JOB });
    expect(t.job.status).toBe("cancelled");
    expect(t.courier.calls).toHaveLength(0);
  });
});
