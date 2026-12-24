import { describe, expect, it } from "vitest";
import {
  ORDER_ACTORS,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  ORDER_TRANSITION_PAIRS,
  allowedNext,
  checkTransition,
  invalidTransitionBody,
  isOrderStatus,
  isTerminalStatus,
  withinAutoLimit,
} from "./states.js";
import type { OrderStatus, TransitionRequest } from "./states.js";

// Phase 98: the order state machine, pure. Every pair of statuses is decided by the table and nothing else.
const ok = (r: TransitionRequest) => checkTransition(r).ok;
const FROM_ALL: (OrderStatus | null)[] = [null, ...ORDER_STATUSES];

describe("transition table", () => {
  it("has 14 moves, each once, and every status appears", () => {
    expect(ORDER_TRANSITIONS).toHaveLength(14);
    expect(new Set(ORDER_TRANSITION_PAIRS).size).toBe(14);
    const seen = new Set(ORDER_TRANSITIONS.flatMap((t) => [t.from, t.to]));
    for (const s of ORDER_STATUSES) expect(seen.has(s), s).toBe(true);
  });
  it("a status is reached by a rule and every rule name is unique", () => {
    expect(new Set(ORDER_TRANSITIONS.map((t) => t.rule)).size).toBe(ORDER_TRANSITIONS.length);
  });
  it("the finished statuses have no way out; every other status has one", () => {
    for (const s of ORDER_STATUSES)
      expect(allowedNext(s).length === 0, s).toBe(isTerminalStatus(s));
    expect(isTerminalStatus("completed") && isTerminalStatus("cancelled")).toBe(true);
  });
  it("every status can be reached from a new order", () => {
    const reach = new Set<OrderStatus>(["draft"]);
    for (let i = 0; i < 10; i += 1)
      for (const s of [...reach]) for (const n of allowedNext(s)) reach.add(n);
    expect([...reach].sort()).toEqual([...ORDER_STATUSES].sort());
  });
  it("no move goes back: the order only moves forward or to cancelled", () => {
    const rank: Record<OrderStatus, number> = {
      draft: 0,
      awaiting_confirmation: 1,
      awaiting_approval: 2,
      accepted: 3,
      confirmed: 4,
      fulfilling: 5,
      completed: 6,
      cancelled: 7,
    };
    for (const t of ORDER_TRANSITIONS)
      if (t.from !== null) expect(rank[t.to], t.rule).toBeGreaterThan(rank[t.from]);
  });
  it("money is never released by the AI: the AI appears only in the creation of a draft", () => {
    for (const t of ORDER_TRANSITIONS)
      expect(t.actors.includes("ai"), t.rule).toBe(t.from === null);
  });
  it("the merchant alone approves, and only the system completes an order", () => {
    expect(ORDER_TRANSITIONS.find((t) => t.rule === "approved")!.actors).toEqual(["merchant"]);
    expect(ORDER_TRANSITIONS.find((t) => t.rule === "delivered_and_paid")!.actors).toEqual([
      "system",
    ]);
  });
});

describe("checkTransition", () => {
  const base = { mode: "auto" as const, totalMinor: 5000, autoLimitMinor: 10000, reason: "why" };
  it("decides every pair of statuses by the table", () => {
    for (const from of FROM_ALL)
      for (const to of ORDER_STATUSES) {
        const inTable = ORDER_TRANSITION_PAIRS.includes(`${from ?? "-"}>${to}`);
        const verdicts = ORDER_ACTORS.map((actor) => checkTransition({ ...base, from, to, actor }));
        if (!inTable)
          for (const v of verdicts)
            expect(v, `${from}>${to}`).toMatchObject({ ok: false, code: "invalid_transition" });
        else
          expect(
            verdicts.some((v) => v.ok) || from === "awaiting_confirmation",
            `${from}>${to}`,
          ).toBe(true);
      }
  });
  it("a move in the table with the wrong actor is refused as actor_not_allowed", () => {
    expect(
      checkTransition({ ...base, from: "awaiting_approval", to: "accepted", actor: "customer" }),
    ).toMatchObject({ ok: false, code: "actor_not_allowed" });
    expect(
      checkTransition({ ...base, from: "awaiting_approval", to: "accepted", actor: "ai" }),
    ).toMatchObject({ ok: false, code: "actor_not_allowed" });
    expect(
      checkTransition({ ...base, from: "fulfilling", to: "completed", actor: "merchant" }),
    ).toMatchObject({ ok: false, code: "actor_not_allowed" });
    expect(checkTransition({ ...base, from: null, to: "draft", actor: "ai" })).toMatchObject({
      ok: true,
      rule: "start",
    });
  });
  it("auto mode within the limit goes straight to accepted, and only there", () => {
    expect(
      checkTransition({
        ...base,
        from: "awaiting_confirmation",
        to: "accepted",
        actor: "customer",
      }),
    ).toMatchObject({ ok: true, rule: "confirmed_auto" });
    expect(
      ok({ ...base, from: "awaiting_confirmation", to: "awaiting_approval", actor: "customer" }),
    ).toBe(false);
  });
  it("approval mode, or a total above the limit, goes to the merchant, and never straight to accepted", () => {
    for (const over of [{ mode: "approval" as const }, { totalMinor: 10001 }]) {
      expect(
        ok({
          ...base,
          ...over,
          from: "awaiting_confirmation",
          to: "awaiting_approval",
          actor: "customer",
        }),
      ).toBe(true);
      expect(
        checkTransition({
          ...base,
          ...over,
          from: "awaiting_confirmation",
          to: "accepted",
          actor: "customer",
        }),
      ).toMatchObject({ ok: false, code: "guard_failed" });
    }
  });
  it("the total exactly at the limit is within it", () => {
    expect(
      ok({
        ...base,
        totalMinor: 10000,
        from: "awaiting_confirmation",
        to: "accepted",
        actor: "customer",
      }),
    ).toBe(true);
  });
  it("missing or odd figures fail closed: the order goes to the merchant", () => {
    for (const odd of [
      { totalMinor: undefined },
      { autoLimitMinor: null },
      { autoLimitMinor: undefined },
      { mode: undefined },
      { totalMinor: -1 },
      { totalMinor: 1.5 },
      { totalMinor: Number.NaN },
      { autoLimitMinor: Number.MAX_SAFE_INTEGER + 2 },
    ]) {
      const r = {
        ...base,
        ...odd,
        from: "awaiting_confirmation" as const,
        actor: "customer" as const,
      };
      expect(ok({ ...r, to: "accepted" }), JSON.stringify(odd)).toBe(false);
      expect(ok({ ...r, to: "awaiting_approval" }), JSON.stringify(odd)).toBe(true);
    }
  });
  it("a cancellation needs a real reason", () => {
    for (const reason of [undefined, "", "   "])
      expect(
        checkTransition({
          from: "accepted",
          to: "cancelled",
          actor: "merchant",
          ...(reason === undefined ? {} : { reason }),
        }),
      ).toMatchObject({ ok: false, code: "reason_required" });
    expect(
      ok({ from: "accepted", to: "cancelled", actor: "merchant", reason: "customer asked" }),
    ).toBe(true);
  });
  it("a finished order cannot move, whoever asks", () => {
    for (const from of ["completed", "cancelled"] as const)
      for (const to of ORDER_STATUSES)
        for (const actor of ORDER_ACTORS)
          expect(ok({ ...base, from, to, actor }), `${from}>${to}`).toBe(false);
  });
  it("the verdict carries the allowed next statuses, which is what the 409 answer lists", () => {
    const v = checkTransition({ ...base, from: "draft", to: "completed", actor: "system" });
    expect(v).toEqual({
      ok: false,
      code: "invalid_transition",
      allowed: ["awaiting_confirmation", "cancelled"],
    });
    expect(invalidTransitionBody("accepted", "draft")).toEqual({
      code: "invalid_transition",
      from: "accepted",
      to: "draft",
      allowed: ["confirmed", "cancelled"],
    });
    expect(checkTransition({ from: null, to: "accepted", actor: "system" })).toMatchObject({
      ok: false,
      allowed: ["draft"],
    });
  });
});

describe("helpers", () => {
  it("withinAutoLimit needs auto mode and two safe whole numbers", () => {
    expect(withinAutoLimit("auto", 0, 0)).toBe(true);
    expect(withinAutoLimit("approval", 1, 10)).toBe(false);
    expect(withinAutoLimit("auto", 11, 10)).toBe(false);
    expect(withinAutoLimit("auto", 1, null)).toBe(false);
  });
  it("isOrderStatus accepts the eight statuses and nothing else", () => {
    for (const s of ORDER_STATUSES) expect(isOrderStatus(s)).toBe(true);
    for (const v of ["", "Draft", "shipped", null, 3]) expect(isOrderStatus(v)).toBe(false);
  });
});
