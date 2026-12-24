import { describe, expect, it } from "vitest";
import {
  AI_REFUND_REQUESTS_PER_SHOP_PER_DAY,
  REFUND_ACTORS,
  REFUND_MODES,
  REFUND_REASONS,
  REFUND_STATUSES,
  REFUND_TRANSITIONS,
  REFUND_TRANSITION_PAIRS,
  aiRefundRequestAllowed,
  allowedNextRefund,
  checkRefundAmount,
  checkRefundTransition,
  isCommittedRefundStatus,
  isFinalRefundStatus,
  isOpenRefundStatus,
  isRefundReason,
  isRefundStatus,
  refundModeFor,
} from "./states.js";
import type { RefundMode, RefundStatus, RefundTransitionRequest } from "./states.js";
import { PAYMENT_STATUSES } from "../payments/states.js";

// Phase 110: the refund state machine and the refund amount rules, pure.
const ok = (r: RefundTransitionRequest) => checkRefundTransition(r).ok;
const code = (r: RefundTransitionRequest) => {
  const v = checkRefundTransition(r);
  return v.ok ? "ok" : v.code;
};
const FROM_ALL: (RefundStatus | null)[] = [null, ...REFUND_STATUSES];

describe("transition table", () => {
  it("has 8 moves, each pair and mode set once, and every status appears", () => {
    expect(REFUND_TRANSITIONS).toHaveLength(8);
    expect(
      new Set(
        REFUND_TRANSITIONS.map((t) => `${t.from ?? "-"}>${t.to}|${[...t.modes].sort().join(",")}`),
      ).size,
    ).toBe(8);
    const seen = new Set(REFUND_TRANSITIONS.flatMap((t) => [t.from, t.to]));
    for (const s of REFUND_STATUSES) expect(seen.has(s), s).toBe(true);
    expect(REFUND_TRANSITION_PAIRS).toHaveLength(8);
    expect(new Set(REFUND_TRANSITIONS.map((t) => t.rule)).size).toBe(8);
  });
  it("rejected, completed and failed have no way out in any mode; every other status has one", () => {
    for (const s of REFUND_STATUSES)
      for (const m of REFUND_MODES) {
        const none = allowedNextRefund(s, m).length === 0;
        if (isFinalRefundStatus(s)) expect(none, `${s}/${m}`).toBe(true);
      }
    expect(allowedNextRefund("requested", "manual")).toEqual(["approved", "rejected"]);
    expect(allowedNextRefund("approved", "manual")).toEqual(["completed", "failed"]);
    expect(allowedNextRefund("approved", "gateway")).toEqual(["processing", "failed"]);
    expect(allowedNextRefund("processing", "manual")).toEqual([]);
    expect(allowedNextRefund("processing", "gateway")).toEqual(["completed", "failed"]);
  });
  it("the AI is an actor of the opening only; the customer is never an actor", () => {
    expect([...REFUND_ACTORS]).toEqual(["merchant", "system", "ai"]);
    for (const t of REFUND_TRANSITIONS)
      if (t.from !== null) expect(t.actors, t.rule).not.toContain("ai");
    expect(REFUND_TRANSITIONS.find((t) => t.from === null)?.actors).toContain("ai");
  });
  it("only a merchant approves or rejects", () => {
    for (const t of REFUND_TRANSITIONS.filter((x) => x.to === "approved" || x.to === "rejected"))
      expect(t.actors).toEqual(["merchant"]);
  });
  it("only the system moves a refund to or out of `processing`, and only for the gateway mode", () => {
    for (const t of REFUND_TRANSITIONS.filter(
      (x) => x.to === "processing" || x.from === "processing",
    )) {
      expect(t.actors).toEqual(["system"]);
      expect(t.modes).toEqual(["gateway"]);
    }
  });
  it("a manual refund is completed only by the merchant; a gateway refund only by the system", () => {
    expect(
      REFUND_TRANSITIONS.find((t) => t.from === "approved" && t.to === "completed")?.actors,
    ).toEqual(["merchant"]);
    expect(
      REFUND_TRANSITIONS.find((t) => t.from === "processing" && t.to === "completed")?.actors,
    ).toEqual(["system"]);
  });
  it("helpers", () => {
    expect(REFUND_STATUSES.every(isRefundStatus)).toBe(true);
    for (const v of ["", "Approved", "paid", null, 3]) expect(isRefundStatus(v)).toBe(false);
    expect(
      REFUND_REASONS.every(isRefundReason) &&
        !isRefundReason("because") &&
        !isRefundReason(undefined),
    ).toBe(true);
    expect(
      isCommittedRefundStatus("approved") &&
        isCommittedRefundStatus("processing") &&
        isCommittedRefundStatus("completed"),
    ).toBe(true);
    expect(
      isCommittedRefundStatus("requested") ||
        isCommittedRefundStatus("rejected") ||
        isCommittedRefundStatus("failed"),
    ).toBe(false);
    expect(
      isOpenRefundStatus("requested") &&
        isOpenRefundStatus("approved") &&
        isOpenRefundStatus("processing") &&
        !isOpenRefundStatus("completed"),
    ).toBe(true);
  });
});

describe("opening", () => {
  const open = (
    actor: "merchant" | "system" | "ai",
    requestedBy: "merchant" | "system" | "ai",
    over: Partial<RefundTransitionRequest> = {},
  ): RefundTransitionRequest => ({
    from: null,
    to: "requested",
    actor,
    mode: "manual",
    requestedBy,
    facts: { amountFits: true, reasonCodeValid: true },
    ...over,
  });
  it("the merchant, the system and the AI may each open a request in their own name", () => {
    for (const a of ["merchant", "system", "ai"] as const) expect(ok(open(a, a)), a).toBe(true);
  });
  it("the record must name the actor that opened it: no request in the name of someone else", () => {
    expect(code(open("ai", "merchant"))).toBe("guard_failed");
    expect(code(open("ai", "system"))).toBe("guard_failed");
    expect(code(open("merchant", "ai"))).toBe("guard_failed");
    expect(code(open("merchant", "merchant", { requestedBy: undefined }))).toBe("guard_failed");
  });
  it("an amount that does not fit, or a reason that is not a code, stops the opening", () => {
    expect(code(open("ai", "ai", { facts: { amountFits: false, reasonCodeValid: true } }))).toBe(
      "guard_failed",
    );
    expect(code(open("ai", "ai", { facts: { amountFits: true, reasonCodeValid: false } }))).toBe(
      "guard_failed",
    );
    expect(code(open("ai", "ai", { facts: {} }))).toBe("guard_failed");
    expect(code(open("ai", "ai", { facts: undefined }))).toBe("guard_failed");
  });
  it("nothing else can be opened", () => {
    for (const to of REFUND_STATUSES.filter((s) => s !== "requested"))
      expect(code({ from: null, to, actor: "merchant", mode: "manual" }), to).toBe(
        "invalid_transition",
      );
  });
});

describe("every pair of statuses is decided by the table", () => {
  it("any move that is not in the table is invalid_transition, for every actor and mode", () => {
    for (const from of FROM_ALL)
      for (const to of REFUND_STATUSES)
        for (const mode of REFUND_MODES)
          for (const actor of REFUND_ACTORS) {
            const inTable = REFUND_TRANSITIONS.some((t) => t.from === from && t.to === to);
            const v = checkRefundTransition({
              from,
              to,
              actor,
              mode,
              requestedBy: actor,
              reason: "x",
              facts: {
                amountFits: true,
                reasonCodeValid: true,
                moneyReturnedStated: true,
                providerConfirmed: true,
              },
            });
            if (!inTable)
              expect(v.ok === false && v.code === "invalid_transition", `${from}>${to}`).toBe(true);
          }
  });
  it("the AI can never make a move after the opening, with every fact given", () => {
    for (const from of REFUND_STATUSES)
      for (const to of REFUND_STATUSES)
        for (const mode of REFUND_MODES) {
          expect(
            ok({
              from,
              to,
              actor: "ai",
              mode,
              reason: "x",
              facts: {
                amountFits: true,
                reasonCodeValid: true,
                moneyReturnedStated: true,
                providerConfirmed: true,
              },
            }),
            `${from}>${to}/${mode}`,
          ).toBe(false);
        }
  });
  it("a final status never moves", () => {
    for (const from of REFUND_STATUSES.filter(isFinalRefundStatus))
      for (const to of REFUND_STATUSES)
        for (const mode of REFUND_MODES)
          for (const actor of REFUND_ACTORS) {
            expect(
              ok({
                from,
                to,
                actor,
                mode,
                reason: "x",
                facts: { amountFits: true, moneyReturnedStated: true, providerConfirmed: true },
              }),
              `${from}>${to}`,
            ).toBe(false);
          }
  });
});

describe("approval, rejection and completion", () => {
  it("approval is the merchant's, and the amount must still fit now", () => {
    expect(
      ok({
        from: "requested",
        to: "approved",
        actor: "merchant",
        mode: "manual",
        facts: { amountFits: true },
      }),
    ).toBe(true);
    expect(
      code({
        from: "requested",
        to: "approved",
        actor: "merchant",
        mode: "manual",
        facts: { amountFits: false },
      }),
    ).toBe("guard_failed");
    expect(code({ from: "requested", to: "approved", actor: "merchant", mode: "manual" })).toBe(
      "guard_failed",
    );
    expect(
      code({
        from: "requested",
        to: "approved",
        actor: "system",
        mode: "manual",
        facts: { amountFits: true },
      }),
    ).toBe("actor_not_allowed");
  });
  it("a rejection or a failure needs a reason that is not blank", () => {
    for (const r of [undefined, "", "   "]) {
      expect(
        code({ from: "requested", to: "rejected", actor: "merchant", mode: "manual", reason: r }),
      ).toBe("reason_required");
      expect(
        code({ from: "approved", to: "failed", actor: "merchant", mode: "manual", reason: r }),
      ).toBe("reason_required");
      expect(
        code({ from: "processing", to: "failed", actor: "system", mode: "gateway", reason: r }),
      ).toBe("reason_required");
    }
    expect(
      ok({
        from: "requested",
        to: "rejected",
        actor: "merchant",
        mode: "manual",
        reason: "item used",
      }),
    ).toBe(true);
  });
  it("a manual refund is completed only when the merchant states the money went back", () => {
    expect(
      ok({
        from: "approved",
        to: "completed",
        actor: "merchant",
        mode: "manual",
        facts: { moneyReturnedStated: true },
      }),
    ).toBe(true);
    expect(code({ from: "approved", to: "completed", actor: "merchant", mode: "manual" })).toBe(
      "guard_failed",
    );
    expect(
      code({
        from: "approved",
        to: "completed",
        actor: "merchant",
        mode: "manual",
        facts: { moneyReturnedStated: false },
      }),
    ).toBe("guard_failed");
    expect(
      code({
        from: "approved",
        to: "completed",
        actor: "system",
        mode: "manual",
        facts: { moneyReturnedStated: true },
      }),
    ).toBe("actor_not_allowed");
    expect(
      code({
        from: "approved",
        to: "completed",
        actor: "merchant",
        mode: "gateway",
        facts: { moneyReturnedStated: true },
      }),
    ).toBe("mode_not_allowed");
  });
  it("a gateway refund goes through processing and is completed only after our own read of the provider", () => {
    expect(ok({ from: "approved", to: "processing", actor: "system", mode: "gateway" })).toBe(true);
    expect(code({ from: "approved", to: "processing", actor: "merchant", mode: "gateway" })).toBe(
      "actor_not_allowed",
    );
    expect(code({ from: "approved", to: "processing", actor: "system", mode: "manual" })).toBe(
      "mode_not_allowed",
    );
    expect(
      ok({
        from: "processing",
        to: "completed",
        actor: "system",
        mode: "gateway",
        facts: { providerConfirmed: true },
      }),
    ).toBe(true);
    expect(code({ from: "processing", to: "completed", actor: "system", mode: "gateway" })).toBe(
      "guard_failed",
    );
    expect(
      code({
        from: "processing",
        to: "completed",
        actor: "system",
        mode: "gateway",
        facts: { providerConfirmed: false },
      }),
    ).toBe("guard_failed");
    // a gateway refund cannot skip `processing`: the pair exists for manual only, so the mode is refused first
    expect(
      code({
        from: "approved",
        to: "completed",
        actor: "system",
        mode: "gateway",
        facts: { providerConfirmed: true },
      }),
    ).toBe("mode_not_allowed");
  });
  it("an approved refund that cannot be paid fails with a reason, by the merchant or the system", () => {
    for (const actor of ["merchant", "system"] as const)
      for (const mode of REFUND_MODES)
        expect(
          ok({ from: "approved", to: "failed", actor, mode, reason: "wallet closed" }),
          `${actor}/${mode}`,
        ).toBe(true);
  });
  it("answers always say which moves would have been allowed, and never throw", () => {
    const v = checkRefundTransition({
      from: "requested",
      to: "completed",
      actor: "merchant",
      mode: "manual",
    });
    expect(v.ok === false && v.allowed).toEqual(["approved", "rejected"]);
    const w = checkRefundTransition({ from: null, to: "approved", actor: "ai", mode: "manual" });
    expect(w.ok === false && w.allowed).toEqual(["requested"]);
  });
});

describe("refund amount", () => {
  const paid: ("confirmed" | "partially_refunded")[] = ["confirmed", "partially_refunded"];
  it("only a paid payment can be refunded", () => {
    for (const s of PAYMENT_STATUSES) {
      const r = checkRefundAmount(s, 1000, 0, 100);
      expect(r.ok, s).toBe(paid.includes(s as "confirmed"));
      if (!r.ok) expect(r.code).toBe("payment_not_paid");
    }
  });
  it("counts what is already promised or returned, and says what is left", () => {
    expect(checkRefundAmount("confirmed", 1000, 0, 1000)).toEqual({ ok: true, leftAfterMinor: 0 });
    expect(checkRefundAmount("confirmed", 1000, 0, 400)).toEqual({ ok: true, leftAfterMinor: 600 });
    expect(checkRefundAmount("partially_refunded", 1000, 400, 600)).toEqual({
      ok: true,
      leftAfterMinor: 0,
    });
    expect(checkRefundAmount("partially_refunded", 1000, 400, 601)).toEqual({
      ok: false,
      code: "exceeds_payment",
    });
  });
  it("refuses a zero, negative, fractional, unsafe or impossible amount", () => {
    for (const a of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2])
      expect(checkRefundAmount("confirmed", 1000, 0, a), String(a)).toEqual({
        ok: false,
        code: "bad_amount",
      });
    expect(checkRefundAmount("confirmed", 1000, 1001, 1)).toEqual({
      ok: false,
      code: "bad_amount",
    });
    expect(checkRefundAmount("confirmed", 1000, -5, 1)).toEqual({ ok: false, code: "bad_amount" });
    expect(checkRefundAmount("confirmed", 0, 0, 1)).toEqual({ ok: false, code: "exceeds_payment" });
  });
  it("two requests that each fit alone cannot both be approved", () => {
    expect(checkRefundAmount("confirmed", 1000, 0, 700).ok).toBe(true);
    expect(checkRefundAmount("confirmed", 1000, 700, 700)).toEqual({
      ok: false,
      code: "exceeds_payment",
    });
  });
});

describe("mode and AI limit", () => {
  it("a link payment refunds through the provider only when the provider can; cash and wallets are recorded by the merchant", () => {
    const m = (a: string, b: boolean): RefundMode => refundModeFor(a as "cod", b);
    expect(m("gateway_link", true)).toBe("gateway");
    expect(m("gateway_link", false)).toBe("manual");
    expect(m("cod", true)).toBe("manual");
    expect(m("manual_wallet", true)).toBe("manual");
  });
  it("the AI daily limit is a proposal of ten and rejects bad counts", () => {
    expect(AI_REFUND_REQUESTS_PER_SHOP_PER_DAY).toBe(10);
    expect(aiRefundRequestAllowed(0) && aiRefundRequestAllowed(9)).toBe(true);
    for (const n of [10, 11, -1, 1.5, Number.NaN])
      expect(aiRefundRequestAllowed(n), String(n)).toBe(false);
  });
});
