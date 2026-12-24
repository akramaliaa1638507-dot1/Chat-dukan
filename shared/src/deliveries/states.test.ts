import { describe, expect, it } from "vitest";
import {
  DELIVERY_ACTORS,
  DELIVERY_FAILURE_REASONS,
  DELIVERY_METHODS,
  DELIVERY_STATUSES,
  DELIVERY_TRANSITIONS,
  allowedNextDelivery,
  canSettleCod,
  checkCodCollection,
  checkDeliveryTransition,
  deliveryEventsFor,
  isDeliveryFailureReason,
  isDeliveryStatus,
  isFinalDeliveryStatus,
  isOpenDeliveryStatus,
} from "./states.js";
import type { DeliveryMethod, DeliveryStatus, DeliveryTransitionRequest } from "./states.js";

// Phase 115: the delivery state machine and the cash on delivery rules, pure.
const ok = (r: DeliveryTransitionRequest) => checkDeliveryTransition(r).ok;
const code = (r: DeliveryTransitionRequest) => {
  const v = checkDeliveryTransition(r);
  return v.ok ? "ok" : v.code;
};
const FROM_ALL: (DeliveryStatus | null)[] = [null, ...DELIVERY_STATUSES];
const rider = { actorIsAssignee: true };

describe("transition table", () => {
  it("has 29 moves, each (pair, method set) once, and every status appears", () => {
    expect(DELIVERY_TRANSITIONS).toHaveLength(29);
    expect(
      new Set(
        DELIVERY_TRANSITIONS.map(
          (t) => `${t.from ?? "-"}>${t.to}|${[...t.methods].sort().join(",")}`,
        ),
      ).size,
    ).toBe(29);
    expect(new Set(DELIVERY_TRANSITIONS.map((t) => t.rule)).size).toBe(29);
    const seen = new Set(DELIVERY_TRANSITIONS.flatMap((t) => [t.from, t.to]));
    for (const s of DELIVERY_STATUSES) expect(seen.has(s), s).toBe(true);
  });
  it("the end states have no way out; `failed` can still become `returned`", () => {
    for (const s of DELIVERY_STATUSES)
      for (const m of DELIVERY_METHODS)
        if (isFinalDeliveryStatus(s)) expect(allowedNextDelivery(s, m), `${s}/${m}`).toEqual([]);
    expect(allowedNextDelivery("failed", "own_rider")).toEqual(["returned"]);
    expect(allowedNextDelivery("failed", "courier")).toEqual(["returned"]);
    expect(isOpenDeliveryStatus("failed")).toBe(false);
    expect(isOpenDeliveryStatus("in_transit")).toBe(true);
  });
  it("an own rider moves step by step; a courier delivery may skip forward", () => {
    expect(allowedNextDelivery("requested", "own_rider")).toEqual(["assigned", "cancelled"]);
    expect(allowedNextDelivery("assigned", "own_rider")).toEqual(["picked_up", "cancelled"]);
    expect(allowedNextDelivery("picked_up", "own_rider")).toEqual([
      "in_transit",
      "failed",
      "returned",
    ]);
    expect(allowedNextDelivery("in_transit", "own_rider")).toEqual([
      "delivered",
      "failed",
      "returned",
    ]);
    expect(allowedNextDelivery("requested", "courier")).toEqual([
      "assigned",
      "picked_up",
      "in_transit",
      "delivered",
      "failed",
      "cancelled",
    ]);
    expect(allowedNextDelivery("assigned", "courier")).toEqual([
      "picked_up",
      "in_transit",
      "delivered",
      "failed",
      "cancelled",
    ]);
  });
  it("no move goes backwards: the order of the statuses only grows", () => {
    const rank: Record<DeliveryStatus, number> = {
      requested: 0,
      assigned: 1,
      picked_up: 2,
      in_transit: 3,
      delivered: 4,
      failed: 4,
      returned: 5,
      cancelled: 4,
    };
    for (const t of DELIVERY_TRANSITIONS)
      if (t.from !== null) expect(rank[t.to], `${t.from}>${t.to}`).toBeGreaterThan(rank[t.from]);
  });
  it("the AI is no actor of any move; the rider never opens, assigns, cancels or returns", () => {
    expect([...DELIVERY_ACTORS]).toEqual(["merchant", "rider", "system"]);
    for (const t of DELIVERY_TRANSITIONS) {
      if (t.from === null || t.to === "assigned" || t.to === "cancelled" || t.to === "returned")
        expect(t.actors, t.rule).not.toContain("rider");
    }
  });
  it("a courier delivery is moved only by the system; an own rider delivery never by the system", () => {
    for (const t of DELIVERY_TRANSITIONS.filter((x) => x.from !== null && x.methods.length === 1)) {
      if (t.methods[0] === "courier") expect(t.actors, t.rule).toEqual(["system"]);
      else expect(t.actors, t.rule).not.toContain("system");
    }
  });
  it("helpers", () => {
    expect(DELIVERY_STATUSES.every(isDeliveryStatus)).toBe(true);
    for (const v of ["", "Delivered", "pending", "out_for_delivery", null, 1])
      expect(isDeliveryStatus(v)).toBe(false);
    expect(
      DELIVERY_FAILURE_REASONS.every(isDeliveryFailureReason) &&
        !isDeliveryFailureReason("rain") &&
        !isDeliveryFailureReason(undefined),
    ).toBe(true);
  });
});

describe("every pair of statuses is decided by the table", () => {
  it("a move that is not in the table is invalid_transition, for every actor and method, with every fact given", () => {
    for (const from of FROM_ALL)
      for (const to of DELIVERY_STATUSES)
        for (const method of DELIVERY_METHODS)
          for (const actor of DELIVERY_ACTORS) {
            const inTable = DELIVERY_TRANSITIONS.some((t) => t.from === from && t.to === to);
            const v = checkDeliveryTransition({
              from,
              to,
              actor,
              method,
              reasonCode: "other",
              reason: "x",
              facts: {
                assigneeIsRider: true,
                actorIsAssignee: true,
                codDue: true,
                codRecorded: true,
              },
            });
            if (!inTable)
              expect(v.ok === false && v.code === "invalid_transition", `${from}>${to}`).toBe(true);
          }
  });
  it("the end states never move, for anyone", () => {
    for (const from of DELIVERY_STATUSES.filter(isFinalDeliveryStatus))
      for (const to of DELIVERY_STATUSES)
        for (const method of DELIVERY_METHODS)
          for (const actor of DELIVERY_ACTORS) {
            expect(
              ok({
                from,
                to,
                actor,
                method,
                reasonCode: "other",
                reason: "x",
                facts: { assigneeIsRider: true, actorIsAssignee: true, codRecorded: true },
              }),
              `${from}>${to}`,
            ).toBe(false);
          }
  });
});

describe("own rider", () => {
  it("the merchant assigns a rider who is a rider; the rider cannot assign", () => {
    expect(
      ok({
        from: "requested",
        to: "assigned",
        actor: "merchant",
        method: "own_rider",
        facts: { assigneeIsRider: true },
      }),
    ).toBe(true);
    expect(
      code({
        from: "requested",
        to: "assigned",
        actor: "merchant",
        method: "own_rider",
        facts: { assigneeIsRider: false },
      }),
    ).toBe("guard_failed");
    expect(
      code({ from: "requested", to: "assigned", actor: "merchant", method: "own_rider" }),
    ).toBe("guard_failed");
    expect(
      code({
        from: "requested",
        to: "assigned",
        actor: "rider",
        method: "own_rider",
        facts: { assigneeIsRider: true, ...rider },
      }),
    ).toBe("actor_not_allowed");
    expect(
      code({
        from: "requested",
        to: "assigned",
        actor: "system",
        method: "own_rider",
        facts: { assigneeIsRider: true },
      }),
    ).toBe("actor_not_allowed");
  });
  it("a rider moves only his own delivery; the merchant may move it for him", () => {
    expect(
      ok({ from: "assigned", to: "picked_up", actor: "rider", method: "own_rider", facts: rider }),
    ).toBe(true);
    expect(
      code({
        from: "assigned",
        to: "picked_up",
        actor: "rider",
        method: "own_rider",
        facts: { actorIsAssignee: false },
      }),
    ).toBe("guard_failed");
    expect(code({ from: "assigned", to: "picked_up", actor: "rider", method: "own_rider" })).toBe(
      "guard_failed",
    );
    expect(ok({ from: "assigned", to: "picked_up", actor: "merchant", method: "own_rider" })).toBe(
      true,
    );
    expect(
      ok({
        from: "picked_up",
        to: "in_transit",
        actor: "rider",
        method: "own_rider",
        facts: rider,
      }),
    ).toBe(true);
    expect(code({ from: "assigned", to: "picked_up", actor: "system", method: "own_rider" })).toBe(
      "actor_not_allowed",
    );
  });
  it("cash comes first: with cash on delivery, delivered needs the collected cash recorded", () => {
    const base = {
      from: "in_transit",
      to: "delivered",
      actor: "rider",
      method: "own_rider",
    } as const;
    expect(code({ ...base, facts: { ...rider, codDue: true } })).toBe("guard_failed");
    expect(code({ ...base, facts: { ...rider, codDue: true, codRecorded: false } })).toBe(
      "guard_failed",
    );
    expect(ok({ ...base, facts: { ...rider, codDue: true, codRecorded: true } })).toBe(true);
    expect(ok({ ...base, facts: { ...rider, codDue: false } })).toBe(true);
    expect(ok({ ...base, facts: rider })).toBe(true);
  });
  it("a failure needs one of the reason codes", () => {
    const base = {
      from: "in_transit",
      to: "failed",
      actor: "rider",
      method: "own_rider",
      facts: rider,
    } as const;
    for (const r of [undefined, "", "rain", "OTHER"])
      expect(code({ ...base, reasonCode: r }), String(r)).toBe("reason_required");
    for (const r of DELIVERY_FAILURE_REASONS) expect(ok({ ...base, reasonCode: r }), r).toBe(true);
  });
  it("only the merchant returns goods or cancels; a cancellation needs a reason", () => {
    expect(ok({ from: "failed", to: "returned", actor: "merchant", method: "own_rider" })).toBe(
      true,
    );
    expect(
      code({ from: "failed", to: "returned", actor: "rider", method: "own_rider", facts: rider }),
    ).toBe("actor_not_allowed");
    expect(
      code({ from: "assigned", to: "cancelled", actor: "merchant", method: "own_rider" }),
    ).toBe("reason_required");
    expect(
      code({
        from: "assigned",
        to: "cancelled",
        actor: "merchant",
        method: "own_rider",
        reason: "  ",
      }),
    ).toBe("reason_required");
    expect(
      ok({
        from: "assigned",
        to: "cancelled",
        actor: "merchant",
        method: "own_rider",
        reason: "customer cancelled",
      }),
    ).toBe(true);
    expect(
      code({
        from: "assigned",
        to: "cancelled",
        actor: "rider",
        method: "own_rider",
        reason: "x",
        facts: rider,
      }),
    ).toBe("actor_not_allowed");
  });
  it("an own rider delivery cannot skip a step", () => {
    expect(
      code({
        from: "assigned",
        to: "delivered",
        actor: "merchant",
        method: "own_rider",
        facts: { codDue: false },
      }),
    ).toBe("method_not_allowed");
    expect(
      code({
        from: "assigned",
        to: "in_transit",
        actor: "rider",
        method: "own_rider",
        facts: rider,
      }),
    ).toBe("method_not_allowed");
    expect(
      code({
        from: "picked_up",
        to: "delivered",
        actor: "rider",
        method: "own_rider",
        facts: rider,
      }),
    ).toBe("method_not_allowed");
  });
});

describe("courier", () => {
  it("the system books and follows the courier's reports, skipping forward when a report is late", () => {
    expect(ok({ from: "requested", to: "assigned", actor: "system", method: "courier" })).toBe(
      true,
    );
    expect(ok({ from: "assigned", to: "delivered", actor: "system", method: "courier" })).toBe(
      true,
    );
    expect(ok({ from: "requested", to: "in_transit", actor: "system", method: "courier" })).toBe(
      true,
    );
    for (const actor of ["merchant", "rider"] as const)
      expect(
        code({ from: "assigned", to: "picked_up", actor, method: "courier", facts: rider }),
        actor,
      ).toBe("actor_not_allowed");
  });
  it("a courier delivery with cash on delivery is delivered only with the cash recorded", () => {
    expect(
      code({
        from: "in_transit",
        to: "delivered",
        actor: "system",
        method: "courier",
        facts: { codDue: true },
      }),
    ).toBe("guard_failed");
    expect(
      ok({
        from: "in_transit",
        to: "delivered",
        actor: "system",
        method: "courier",
        facts: { codDue: true, codRecorded: true },
      }),
    ).toBe(true);
  });
  it("a courier failure needs a reason code too; the system may cancel before pickup with a reason", () => {
    expect(code({ from: "in_transit", to: "failed", actor: "system", method: "courier" })).toBe(
      "reason_required",
    );
    expect(
      ok({
        from: "in_transit",
        to: "failed",
        actor: "system",
        method: "courier",
        reasonCode: "address_not_found",
      }),
    ).toBe(true);
    expect(
      ok({
        from: "requested",
        to: "cancelled",
        actor: "system",
        method: "courier",
        reason: "courier refused the booking",
      }),
    ).toBe(true);
  });
});

describe("opening and answers", () => {
  it("the merchant and the system open a delivery; the rider does not; nothing else can be opened", () => {
    for (const method of DELIVERY_METHODS) {
      expect(ok({ from: null, to: "requested", actor: "merchant", method })).toBe(true);
      expect(ok({ from: null, to: "requested", actor: "system", method })).toBe(true);
      expect(code({ from: null, to: "requested", actor: "rider", method, facts: rider })).toBe(
        "actor_not_allowed",
      );
    }
    for (const to of DELIVERY_STATUSES.filter((s) => s !== "requested"))
      expect(code({ from: null, to, actor: "merchant", method: "own_rider" }), to).toBe(
        "invalid_transition",
      );
  });
  it("answers say which moves would have been allowed, and never throw", () => {
    const v = checkDeliveryTransition({
      from: "requested",
      to: "delivered",
      actor: "merchant",
      method: "own_rider",
    });
    expect(v.ok === false && v.allowed).toEqual(["assigned", "cancelled"]);
    const w = checkDeliveryTransition({
      from: null,
      to: "assigned",
      actor: "merchant",
      method: "courier",
    });
    expect(w.ok === false && w.allowed).toEqual(["requested"]);
  });
  it("events: the opening, every move, the booking of a courier, a failure and a delivery", () => {
    expect(deliveryEventsFor(null, "requested", "courier")).toEqual(["delivery.requested"]);
    expect(deliveryEventsFor("requested", "assigned", "courier")).toEqual([
      "delivery.status_changed",
      "delivery.booked",
    ]);
    expect(deliveryEventsFor("requested", "assigned", "own_rider")).toEqual([
      "delivery.status_changed",
    ]);
    expect(deliveryEventsFor("in_transit", "failed", "own_rider")).toEqual([
      "delivery.status_changed",
      "delivery.failed",
    ]);
    expect(deliveryEventsFor("in_transit", "delivered", "courier")).toEqual([
      "delivery.status_changed",
      "delivery.delivered",
    ]);
    const m: DeliveryMethod = "own_rider";
    expect(deliveryEventsFor("failed", "returned", m)).toEqual(["delivery.status_changed"]);
  });
});

describe("cash on delivery", () => {
  it("checks the cash collected against the cash due and records a shortage or an excess", () => {
    expect(checkCodCollection(5000, 5000)).toEqual({
      ok: true,
      matches: true,
      shortMinor: 0,
      overMinor: 0,
    });
    expect(checkCodCollection(5000, 4500)).toEqual({
      ok: true,
      matches: false,
      shortMinor: 500,
      overMinor: 0,
    });
    expect(checkCodCollection(5000, 5200)).toEqual({
      ok: true,
      matches: false,
      shortMinor: 0,
      overMinor: 200,
    });
    expect(checkCodCollection(5000, 0)).toEqual({
      ok: true,
      matches: false,
      shortMinor: 5000,
      overMinor: 0,
    });
  });
  it("refuses a bad amount, and a delivery without cash due has nothing to record", () => {
    for (const a of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000_001])
      expect(checkCodCollection(5000, a), String(a)).toEqual({ ok: false, code: "bad_amount" });
    for (const d of [0, -5, 1.5, Number.NaN])
      expect(checkCodCollection(d, 100), String(d)).toEqual({ ok: false, code: "no_cod_due" });
  });
  it("the cash is settled once, for a delivered delivery with cash recorded", () => {
    expect(canSettleCod("delivered", 5000, false)).toBe(true);
    expect(canSettleCod("delivered", 5000, true)).toBe(false);
    expect(canSettleCod("delivered", 0, false)).toBe(false);
    expect(canSettleCod("delivered", 1.5, false)).toBe(false);
    for (const s of DELIVERY_STATUSES.filter((x) => x !== "delivered"))
      expect(canSettleCod(s, 5000, false), s).toBe(false);
  });
});
