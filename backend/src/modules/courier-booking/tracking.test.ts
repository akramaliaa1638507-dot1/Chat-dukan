import { describe, expect, it } from "vitest";
import { createTrackingHandler, readEvents } from "./tracking.js";
import type { TrackedJob } from "./tracking.js";

const event = (status: string, extra: Record<string, unknown> = {}, at = "2026-12-25T10:00:00Z") => ({ event_id: `e-${status}`, external_id: "B1", status, occurred_at: at, ...extra });

function setup(job: TrackedJob | null) {
  const reports: unknown[] = [];
  const audits: string[] = [];
  const stored: string[] = [];
  let cancelled = 0;
  const handler = createTrackingHandler(
    {
      repo: {
        jobByBooking: async () => job,
        addEvent: async (_q, _s, _j, _c, e) => void stored.push(e.status),
        cancelJob: async () => void (cancelled += 1),
      },
      deliveries: {
        courierReport: async (_s, _d, body) => {
          reports.push(body);
          return { delivery: undefined as never, applied: true };
        },
      },
    },
    "fake",
  );
  const run = (events: unknown[], attempts = 1) =>
    handler({
      shopId: "11000000-0000-4000-8000-000000000001",
      payload: { events },
      event: { attempts },
      logger: { warn: () => undefined },
      inTx: (fn: (q: unknown) => Promise<unknown>) =>
        fn({
          query: async (_text: string, values?: unknown[]) => {
            audits.push(JSON.stringify(values));
            return { rows: [], rowCount: 0 };
          },
        }),
    } as never);
  return { run, reports, audits, stored, cancelled: () => cancelled };
}

const booked: TrackedJob = { id: "j", status: "booked", deliveryId: "d", cashDue: false };

describe("courier tracking", () => {
  it("applies events oldest first and stores each", async () => {
    const t = setup(booked);
    await t.run([event("delivered", {}, "2026-12-25T12:00:00Z"), event("picked_up")]);
    expect(t.reports).toEqual([{ to: "picked_up", collectedMinor: null }, { to: "delivered", collectedMinor: null }]);
    expect(t.stored).toEqual(["picked_up", "delivered"]);
  });

  it("never guesses the cash of a delivered parcel", async () => {
    const t = setup({ ...booked, cashDue: true });
    await t.run([event("delivered")]);
    expect(t.reports).toHaveLength(0);
    expect(t.audits.join()).toContain("courier.delivered_without_cash");
  });

  it("a cancellation by the courier ends the job, not the delivery", async () => {
    const t = setup(booked);
    await t.run([event("cancelled")]);
    expect(t.cancelled()).toBe(1);
    expect(t.reports).toHaveLength(0);
  });

  it("an unknown booking is tried again, then skipped", async () => {
    const t = setup(null);
    let failed = false;
    await t.run([event("picked_up")]).catch(() => (failed = true));
    expect(failed).toBe(true);
    await t.run([event("picked_up")], 5);
  });

  it("damaged entries are skipped", () => {
    expect(readEvents({ events: [null, { status: "lost" }, event("in_transit")] })).toHaveLength(1);
  });
});
