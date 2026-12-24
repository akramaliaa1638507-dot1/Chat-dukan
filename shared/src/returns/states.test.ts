import { describe, expect, it } from "vitest";
import {
  RETURN_ACTORS,
  RETURN_OUTCOMES,
  RETURN_STATUSES,
  RETURN_TRANSITIONS,
  RETURN_TRANSITION_PAIRS,
  allowedNextReturn,
  checkReturnTransition,
  isFinalReturnStatus,
  isReturnOutcome,
  isReturnStatus,
  returnWindowOpen,
} from "./states.js";
import type { ReturnStatus, ReturnTransitionRequest } from "./states.js";

// Phase 110: the return state machine and the return window, pure.
const ok = (r: ReturnTransitionRequest) => checkReturnTransition(r).ok;
const code = (r: ReturnTransitionRequest) => {
  const v = checkReturnTransition(r);
  return v.ok ? "ok" : v.code;
};
const FROM_ALL: (ReturnStatus | null)[] = [null, ...RETURN_STATUSES];

describe("transition table", () => {
  it("has 6 moves, each once, and every status appears", () => {
    expect(RETURN_TRANSITIONS).toHaveLength(6);
    expect(new Set(RETURN_TRANSITION_PAIRS).size).toBe(6);
    const seen = new Set(RETURN_TRANSITIONS.flatMap((t) => [t.from, t.to]));
    for (const s of RETURN_STATUSES) expect(seen.has(s), s).toBe(true);
    expect(new Set(RETURN_TRANSITIONS.map((t) => t.rule)).size).toBe(6);
  });
  it("rejected and closed have no way out; every other status has one", () => {
    for (const s of RETURN_STATUSES)
      expect(allowedNextReturn(s).length === 0, s).toBe(isFinalReturnStatus(s));
  });
  it("every status can be reached from a new request", () => {
    const reach = new Set<ReturnStatus>(["requested"]);
    for (let i = 0; i < 6; i += 1)
      for (const s of [...reach]) for (const n of allowedNextReturn(s)) reach.add(n);
    expect([...reach].sort()).toEqual([...RETURN_STATUSES].sort());
  });
  it("the AI only opens a request; a person decides", () => {
    for (const t of RETURN_TRANSITIONS)
      if (t.from !== null) expect(t.actors, t.rule).not.toContain("ai");
    expect([...RETURN_ACTORS]).toEqual(["merchant", "system", "ai"]);
    for (const t of RETURN_TRANSITIONS.filter(
      (x) => x.to === "approved" || x.to === "rejected" || x.to === "received",
    ))
      expect(t.actors).toEqual(["merchant"]);
  });
  it("helpers", () => {
    expect(RETURN_STATUSES.every(isReturnStatus) && RETURN_OUTCOMES.every(isReturnOutcome)).toBe(
      true,
    );
    for (const v of ["", "Closed", "done", null, 1]) expect(isReturnStatus(v)).toBe(false);
    expect(isReturnOutcome("refund")).toBe(false);
  });
});

describe("decisions", () => {
  it("any move not in the table is invalid, for every actor, with every fact given", () => {
    for (const from of FROM_ALL)
      for (const to of RETURN_STATUSES)
        for (const actor of RETURN_ACTORS) {
          const inTable = RETURN_TRANSITIONS.some((t) => t.from === from && t.to === to);
          if (!inTable)
            expect(
              code({ from, to, actor, windowOpen: true, outcome: "no_remedy", reason: "x" }),
              `${from}>${to}`,
            ).toBe("invalid_transition");
        }
  });
  it("opening needs the window open; the AI may open", () => {
    expect(ok({ from: null, to: "requested", actor: "ai", windowOpen: true })).toBe(true);
    expect(code({ from: null, to: "requested", actor: "ai", windowOpen: false })).toBe(
      "guard_failed",
    );
    expect(code({ from: null, to: "requested", actor: "ai" })).toBe("guard_failed");
  });
  it("the AI cannot approve, reject, receive or close", () => {
    for (const [from, to] of [
      ["requested", "approved"],
      ["requested", "rejected"],
      ["approved", "received"],
      ["approved", "closed"],
      ["received", "closed"],
    ] as const)
      expect(
        code({ from, to, actor: "ai", outcome: "no_remedy", reason: "x" }),
        `${from}>${to}`,
      ).toBe("actor_not_allowed");
  });
  it("a rejection needs a reason", () => {
    expect(code({ from: "requested", to: "rejected", actor: "merchant" })).toBe("reason_required");
    expect(code({ from: "requested", to: "rejected", actor: "merchant", reason: "  " })).toBe(
      "reason_required",
    );
    expect(
      ok({ from: "requested", to: "rejected", actor: "merchant", reason: "outside the window" }),
    ).toBe(true);
  });
  it("an item that never came closes as item_never_sent, by the merchant or the system", () => {
    for (const actor of ["merchant", "system"] as const) {
      expect(ok({ from: "approved", to: "closed", actor, outcome: "item_never_sent" }), actor).toBe(
        true,
      );
      expect(code({ from: "approved", to: "closed", actor, outcome: "no_remedy" }), actor).toBe(
        "guard_failed",
      );
      expect(code({ from: "approved", to: "closed", actor }), actor).toBe("guard_failed");
    }
  });
  it("a received item closes with a real outcome, by the merchant only", () => {
    for (const o of ["refund_requested", "replacement_sent", "no_remedy"] as const)
      expect(ok({ from: "received", to: "closed", actor: "merchant", outcome: o }), o).toBe(true);
    expect(
      code({ from: "received", to: "closed", actor: "merchant", outcome: "item_never_sent" }),
    ).toBe("guard_failed");
    expect(code({ from: "received", to: "closed", actor: "merchant" })).toBe("guard_failed");
    expect(code({ from: "received", to: "closed", actor: "system", outcome: "no_remedy" })).toBe(
      "actor_not_allowed",
    );
  });
  it("says which moves were allowed", () => {
    const v = checkReturnTransition({ from: "requested", to: "closed", actor: "merchant" });
    expect(v.ok === false && v.allowed).toEqual(["approved", "rejected"]);
  });
});

describe("return window", () => {
  const d = new Date("2026-12-01T10:00:00Z");
  const plus = (ms: number) => new Date(d.getTime() + ms);
  const DAY = 86_400_000;
  it("is open from delivery up to the last moment of the last day", () => {
    expect(returnWindowOpen(d, d, 7)).toBe(true);
    expect(returnWindowOpen(d, plus(7 * DAY), 7)).toBe(true);
    expect(returnWindowOpen(d, plus(7 * DAY + 1), 7)).toBe(false);
  });
  it("is closed before the delivery, for an order not delivered, a bad date or a window of zero or less", () => {
    expect(returnWindowOpen(d, plus(-1), 7)).toBe(false);
    expect(returnWindowOpen(null, d, 7)).toBe(false);
    expect(returnWindowOpen(new Date("nope"), d, 7)).toBe(false);
    expect(returnWindowOpen(d, new Date("nope"), 7)).toBe(false);
    for (const n of [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(returnWindowOpen(d, d, n), String(n)).toBe(false);
  });
});
