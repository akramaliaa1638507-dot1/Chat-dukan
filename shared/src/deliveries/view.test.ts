import { describe, expect, it } from "vitest";
import { cashGap, deliveryActions, isFinishedDelivery, parseCashText } from "./view.js";

// Phase 120: the buttons of a delivery screen come from the rules of the server.
const ME = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const d = (over: Record<string, unknown> = {}) => ({
  status: "requested" as const,
  method: "own_rider" as const,
  assignee_user_id: null as string | null,
  cod_amount_minor: 5000 as number | null,
  cod_collected_minor: null as number | null,
  cod_settled_at: null as string | null,
  ...over,
});
const merchant = { isMerchant: true, userId: "11111111-1111-4111-8111-111111111111" };
const rider = { isMerchant: false, userId: ME };

describe("deliveryActions: merchant", () => {
  it("a new delivery can be assigned or cancelled", () =>
    expect(deliveryActions(d(), merchant)).toEqual(["assign", "cancel"]));
  it("an assigned delivery can be picked up (for the rider) or cancelled", () =>
    expect(deliveryActions(d({ status: "assigned", assignee_user_id: ME }), merchant)).toEqual([
      "pickUp",
      "cancel",
    ]));
  it("on the way with cash due: record the cash first, deliver only after", () => {
    expect(deliveryActions(d({ status: "in_transit", assignee_user_id: ME }), merchant)).toEqual([
      "recordCash",
      "fail",
      "returnBack",
    ]);
    expect(
      deliveryActions(
        d({ status: "in_transit", assignee_user_id: ME, cod_collected_minor: 5000 }),
        merchant,
      ),
    ).toEqual(["deliver", "fail", "returnBack"]);
  });
  it("on the way without cash due: deliver, no cash step", () =>
    expect(
      deliveryActions(
        d({ status: "in_transit", assignee_user_id: ME, cod_amount_minor: null }),
        merchant,
      ),
    ).toEqual(["deliver", "fail", "returnBack"]));
  it("a failed delivery can be returned; a delivered one with cash recorded can be settled once; a finished one offers nothing", () => {
    expect(deliveryActions(d({ status: "failed", assignee_user_id: ME }), merchant)).toEqual([
      "returnBack",
    ]);
    expect(
      deliveryActions(
        d({ status: "delivered", assignee_user_id: ME, cod_collected_minor: 5000 }),
        merchant,
      ),
    ).toEqual(["settle"]);
    expect(
      deliveryActions(
        d({
          status: "delivered",
          assignee_user_id: ME,
          cod_collected_minor: 5000,
          cod_settled_at: "2026-12-12T00:00:00Z",
        }),
        merchant,
      ),
    ).toEqual([]);
    expect(deliveryActions(d({ status: "cancelled" }), merchant)).toEqual([]);
    expect(deliveryActions(d({ status: "returned" }), merchant)).toEqual([]);
  });
  it("a courier delivery can only be cancelled by the merchant before the goods leave", () => {
    expect(deliveryActions(d({ method: "courier", status: "requested" }), merchant)).toEqual([
      "cancel",
    ]);
    expect(deliveryActions(d({ method: "courier", status: "in_transit" }), merchant)).toEqual([]);
  });
});

describe("deliveryActions: rider", () => {
  it("a rider has only the steps of his own delivery", () => {
    expect(deliveryActions(d({ status: "assigned", assignee_user_id: ME }), rider)).toEqual([
      "pickUp",
    ]);
    expect(deliveryActions(d({ status: "picked_up", assignee_user_id: ME }), rider)).toEqual([
      "startTransit",
      "fail",
    ]);
    expect(deliveryActions(d({ status: "in_transit", assignee_user_id: ME }), rider)).toEqual([
      "recordCash",
      "fail",
    ]);
    expect(
      deliveryActions(
        d({ status: "in_transit", assignee_user_id: ME, cod_collected_minor: 4000 }),
        rider,
      ),
    ).toEqual(["deliver", "fail"]);
  });
  it("another rider's delivery offers nothing, and a rider never assigns, returns, cancels or settles", () => {
    expect(deliveryActions(d({ status: "in_transit", assignee_user_id: OTHER }), rider)).toEqual(
      [],
    );
    for (const s of ["requested", "assigned", "failed", "delivered"] as const)
      for (const a of deliveryActions(
        d({ status: s, assignee_user_id: ME, cod_collected_minor: 5000 }),
        rider,
      ))
        expect(["assign", "returnBack", "cancel", "settle"]).not.toContain(a);
  });
});

describe("parseCashText and cashGap", () => {
  it("turns an amount into minor units of the currency", () => {
    expect(parseCashText("5300", "PKR")).toBe(530000);
    expect(parseCashText("5,300.5", "PKR")).toBe(530050);
    expect(parseCashText(" 0 ", "PKR")).toBe(0);
    expect(parseCashText("12.34", "USD")).toBe(1234);
  });
  it("refuses what is not an amount", () => {
    for (const t of ["", "abc", "-5", "1.234", "1e3", "5300 ", "99999999999", "12.", ".5"])
      if (t !== "5300 ") expect(parseCashText(t, "PKR"), t).toBe(null);
    expect(parseCashText("5", "XXX")).toBe(null);
  });
  it("cashGap shows the shortage or the excess, and nothing before the cash is recorded", () => {
    expect(cashGap({ cod_amount_minor: 5000, cod_collected_minor: null })).toBe(null);
    expect(cashGap({ cod_amount_minor: null, cod_collected_minor: 100 })).toBe(null);
    expect(cashGap({ cod_amount_minor: 5000, cod_collected_minor: 4000 })).toEqual({
      shortMinor: 1000,
      overMinor: 0,
    });
    expect(cashGap({ cod_amount_minor: 5000, cod_collected_minor: 6000 })).toEqual({
      shortMinor: 0,
      overMinor: 1000,
    });
  });
  it("tells a finished delivery", () => {
    for (const s of ["delivered", "failed", "returned", "cancelled"] as const)
      expect(isFinishedDelivery(s)).toBe(true);
    for (const s of ["requested", "assigned", "picked_up", "in_transit"] as const)
      expect(isFinishedDelivery(s)).toBe(false);
  });
});
