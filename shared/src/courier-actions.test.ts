import { describe, expect, it } from "vitest";
import { canBookCourier, courierJobActions } from "./courier-actions.js";

const job = { status: "held" as const, booking_unknown: false, courier_delivered: false, cash_due: true };

describe("courier job buttons", () => {
  it("offers no retry while a booking may exist", () => {
    expect(courierJobActions(job)).toEqual(["retry", "cancel"]);
    expect(courierJobActions({ ...job, booking_unknown: true })).toEqual(["cancelChecked"]);
  });

  it("asks for cash only after delivery", () => {
    expect(courierJobActions({ ...job, status: "booked" })).toEqual(["cancel"]);
    expect(courierJobActions({ ...job, status: "booked", courier_delivered: true })).toEqual(["cash"]);
    expect(courierJobActions({ ...job, status: "booked", courier_delivered: true, cash_due: false })).toEqual([]);
  });
});

describe("book courier button", () => {
  const d = { method: "courier", status: "requested", courier_key: "leopards" };
  it("is offered only for a waiting courier delivery", () => {
    expect(canBookCourier(d)).toBe(true);
    for (const patch of [{ method: "own_rider" }, { status: "assigned" }, { courier_key: "manual_courier" }]) expect(canBookCourier({ ...d, ...patch })).toBe(false);
  });
});
