import { describe, expect, it } from "vitest";
import type { TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import type { CourierApiRepo, CourierJobView } from "./api-repo.js";
import { createCourierApiService } from "./api.js";

const ID = "11000000-0000-4000-8000-000000000001";
const job: CourierJobView = { id: ID, deliveryId: ID, orderId: ID, codAmountMinor: 500, currency: "PKR", cashDue: true, courierKey: "fake", status: "held", holdReason: "x", bookingRef: null, attemptsMade: 1, bookingUnknown: false, courierDelivered: false, createdAt: "2026-12-25T00:00:00.000Z" };

function setup(patch: Partial<CourierJobView> = {}, delivery = { method: "courier", status: "requested", cashDue: true, liveJob: false }) {
  const events: string[] = [];
  const repo: CourierApiRepo = { exceptions: async () => [], jobs: async () => [{ ...job, ...patch }], delivery: async () => delivery, settings: async () => [], saveSettings: async () => undefined };
  const q = { query: async () => ({ rows: [], rowCount: 0 }) };
  const tx = { inShopTx: async (_u: string, _s: string, fn: (x: unknown) => Promise<unknown>) => fn(q) } as unknown as TxRunner;
  const outbox = { enqueue: async (_q: unknown, i: { eventType: string }) => (events.push(i.eventType), { id: "e", inserted: true }) } as unknown as Outbox;
  return { service: createCourierApiService({ tx, repo, outbox, courierKnown: () => false }), events };
}

const refused = async (work: Promise<unknown>) => {
  let code = "";
  await work.catch((e: { code: string }) => (code = e.code));
  return code;
};

describe("courier API service", () => {
  it("dispatch stores one event, and refuses a delivery that has a live job", async () => {
    const t = setup();
    await t.service.dispatch(ID, ID, ID);
    expect(t.events).toEqual(["courier.dispatch"]);
    const busy = setup({}, { method: "courier", status: "requested", cashDue: false, liveJob: true });
    expect(await refused(busy.service.dispatch(ID, ID, ID))).toBe("courier_job_exists");
  });

  it("never retries while a booking may exist", async () => {
    const t = setup({ bookingUnknown: true });
    expect(await refused(t.service.retry(ID, ID, ID))).toBe("booking_unknown");
    expect(await refused(t.service.cancel(ID, ID, ID, false))).toBe("booking_unknown");
    await t.service.cancel(ID, ID, ID, true);
    expect(t.events).toEqual(["courier.cancel"]);
  });

  it("takes cash only after the courier reported delivery", async () => {
    expect(await refused(setup({ status: "booked" }).service.recordCash(ID, ID, ID, 500))).toBe("courier_cash_not_due");
    const t = setup({ status: "booked", courierDelivered: true });
    await t.service.recordCash(ID, ID, ID, 500);
    expect(t.events).toEqual(["courier.cash"]);
  });

  it("does not switch on a courier without an adapter", async () => {
    expect(await refused(setup().service.saveSettings(ID, ID, "fake", { enabled: true, priority: 1, pickup: {} }))).toBe("courier_unknown");
  });
});
