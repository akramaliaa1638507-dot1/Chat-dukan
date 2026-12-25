import { describe, expect, it } from "vitest";
import { exceptionsOf } from "./rules.js";
import type { DeliveryFacts } from "./rules.js";

const now = new Date("2026-12-25T00:00:00Z");
const fine: DeliveryFacts = { status: "in_transit", addressIncomplete: false, failureReason: null, failedTimes: 0, lastNewsAt: now, courierStatuses: ["picked_up"], bookingUnknown: false };

describe("delivery exceptions", () => {
  it("a normal delivery has none", () => {
    expect(exceptionsOf(fine, now)).toEqual([]);
  });

  it("finds a delay only after 72 hours of silence", () => {
    expect(exceptionsOf({ ...fine, lastNewsAt: new Date("2026-12-22T00:00:00Z") }, now)).toEqual([]);
    expect(exceptionsOf({ ...fine, lastNewsAt: new Date("2026-12-21T00:00:00Z") }, now)).toEqual(["unusual_delay"]);
  });

  it("finds address, repeated failure, conflict and recovery", () => {
    const bad = { ...fine, status: "failed", failureReason: "address_not_found", failedTimes: 2, courierStatuses: ["delivered", "in_transit"], bookingUnknown: true };
    expect(exceptionsOf(bad, now)).toEqual(["ambiguous_address", "repeated_failure", "conflicting_tracking", "complex_recovery"]);
  });

  it("a finished delivery reports only a courier that goes back", () => {
    const done = { ...fine, status: "delivered", addressIncomplete: true, courierStatuses: ["delivered"] };
    expect(exceptionsOf(done, now)).toEqual([]);
    expect(exceptionsOf({ ...done, courierStatuses: ["delivered", "in_transit"] }, now)).toEqual(["conflicting_tracking"]);
  });
});
