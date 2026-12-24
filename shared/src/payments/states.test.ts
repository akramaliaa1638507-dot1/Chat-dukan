import { describe, expect, it } from "vitest";
import {
  PAYMENT_ACTORS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PAYMENT_TRANSITIONS,
  PAYMENT_TRANSITION_PAIRS,
  allowedNextPayment,
  checkPaymentTransition,
  isFinalPaymentStatus,
  isPaidStatus,
  isPaymentMethod,
  isPaymentStatus,
  isProofLevel,
} from "./states.js";
import type { PaymentMethod, PaymentStatus, PaymentTransitionRequest } from "./states.js";

// Phase 103: the payment state machine, pure.
const FROM_ALL: (PaymentStatus | null)[] = [null, ...PAYMENT_STATUSES];
const ok = (r: PaymentTransitionRequest) => checkPaymentTransition(r).ok;
const reason = "because";

describe("transition table", () => {
  it("has 15 moves, each pair and method set once, and every status appears", () => {
    expect(PAYMENT_TRANSITIONS).toHaveLength(15);
    expect(new Set(PAYMENT_TRANSITION_PAIRS).size).toBe(15);
    const seen = new Set(PAYMENT_TRANSITIONS.flatMap((t) => [t.from, t.to]));
    for (const s of PAYMENT_STATUSES) expect(seen.has(s), s).toBe(true);
    // `order_cancelled` names two moves (from pending and from awaiting_review), so 14 different rule names. (Found by the first real run in phase 105.)
    expect(new Set(PAYMENT_TRANSITIONS.map((t) => t.rule)).size).toBe(14);
  });
  it("failed, cancelled and refunded have no way out; confirmed can still be refunded", () => {
    for (const s of PAYMENT_STATUSES)
      for (const m of PAYMENT_METHODS)
        expect(allowedNextPayment(s, m).length === 0, `${s}/${m}`).toBe(
          isFinalPaymentStatus(s) ||
            (s === "authorized" && m !== "gateway_link") ||
            (s === "awaiting_review" && m !== "manual_wallet"),
        );
    expect(allowedNextPayment("confirmed", "cod")).toEqual(["partially_refunded", "refunded"]);
  });
  it("only the merchant and the system act; the AI and the customer never change a payment", () => {
    expect([...PAYMENT_ACTORS]).toEqual(["merchant", "system"]);
    for (const t of PAYMENT_TRANSITIONS)
      for (const a of t.actors) expect(["merchant", "system"]).toContain(a);
  });
  it("only the system moves money back: every refund move is the system's", () => {
    for (const t of PAYMENT_TRANSITIONS.filter(
      (x) => x.to === "partially_refunded" || x.to === "refunded",
    ))
      expect(t.actors).toEqual(["system"]);
  });
  it("a manual wallet payment can reach confirmed only through awaiting_review; cash never goes through review; a link never goes through review", () => {
    expect(allowedNextPayment("pending", "manual_wallet")).toEqual([
      "awaiting_review",
      "failed",
      "cancelled",
    ]);
    expect(allowedNextPayment("pending", "cod")).toEqual(["confirmed", "cancelled"]);
    expect(allowedNextPayment("pending", "gateway_link")).toEqual([
      "authorized",
      "confirmed",
      "failed",
      "cancelled",
    ]);
    expect(allowedNextPayment("awaiting_review", "cod")).toEqual([]);
  });
  it("helpers", () => {
    expect(PAYMENT_STATUSES.every(isPaymentStatus) && PAYMENT_METHODS.every(isPaymentMethod)).toBe(
      true,
    );
    for (const v of ["", "Pending", "paid", null, 3]) expect(isPaymentStatus(v)).toBe(false);
    expect(
      isPaidStatus("confirmed") &&
        isPaidStatus("partially_refunded") &&
        !isPaidStatus("refunded") &&
        !isPaidStatus("authorized"),
    ).toBe(true);
    expect(
      isProofLevel("provider_confirmed") &&
        isProofLevel("merchant_confirmed") &&
        !isProofLevel("screenshot_checked") &&
        !isProofLevel("none"),
    ).toBe(true);
  });
});

describe("checkPaymentTransition", () => {
  const all = (method: PaymentMethod) => ({
    method,
    facts: {
      delivered: true,
      cashRecorded: true,
      providerConfirmed: true,
      proofChecksPassed: true,
      refundApproved: true,
    },
    reason,
  });
  it("every pair outside the table is invalid, whoever asks, with whatever facts", () => {
    for (const from of FROM_ALL)
      for (const to of PAYMENT_STATUSES) {
        if (PAYMENT_TRANSITION_PAIRS.includes(`${from ?? "-"}>${to}`)) continue;
        for (const method of PAYMENT_METHODS)
          for (const actor of PAYMENT_ACTORS)
            expect(
              checkPaymentTransition({ from, to, actor, ...all(method) }),
              `${from}>${to}`,
            ).toMatchObject({ ok: false, code: "invalid_transition" });
      }
  });
  it("a method that may not use a move is refused as method_not_allowed", () => {
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "awaiting_review",
        actor: "system",
        ...all("cod"),
      }),
    ).toMatchObject({ ok: false, code: "method_not_allowed" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "confirmed",
        actor: "merchant",
        ...all("manual_wallet"),
      }),
    ).toMatchObject({ ok: false, code: "method_not_allowed" });
    expect(
      checkPaymentTransition({ from: "pending", to: "authorized", actor: "system", ...all("cod") }),
    ).toMatchObject({ ok: false, code: "method_not_allowed" });
  });
  it("a customer screenshot is never proof: a manual payment cannot be confirmed straight from pending", () => {
    for (const actor of PAYMENT_ACTORS)
      expect(ok({ from: "pending", to: "confirmed", actor, ...all("manual_wallet") })).toBe(false);
  });
  it("manual wallet: pending to awaiting_review is the system's; the checks decide the level, never the status", () => {
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "awaiting_review",
        actor: "system",
        method: "manual_wallet",
        facts: { proofChecksPassed: true },
      }),
    ).toEqual({ ok: true, rule: "proof_received", verification: "screenshot_checked" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "awaiting_review",
        actor: "system",
        method: "manual_wallet",
        facts: { proofChecksPassed: false },
      }),
    ).toEqual({ ok: true, rule: "proof_received", verification: "none" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "awaiting_review",
        actor: "system",
        method: "manual_wallet",
      }),
    ).toMatchObject({ ok: true, verification: "none" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "awaiting_review",
        actor: "merchant",
        method: "manual_wallet",
      }),
    ).toMatchObject({ ok: false, code: "actor_not_allowed" });
  });
  it("manual wallet: the merchant confirms from review as merchant_confirmed; the system needs a real provider or bank signal", () => {
    expect(
      checkPaymentTransition({
        from: "awaiting_review",
        to: "confirmed",
        actor: "merchant",
        method: "manual_wallet",
      }),
    ).toEqual({ ok: true, rule: "reviewed_ok", verification: "merchant_confirmed" });
    expect(
      checkPaymentTransition({
        from: "awaiting_review",
        to: "confirmed",
        actor: "system",
        method: "manual_wallet",
        facts: { providerConfirmed: true },
      }),
    ).toMatchObject({ ok: true, verification: "provider_confirmed" });
    expect(
      checkPaymentTransition({
        from: "awaiting_review",
        to: "confirmed",
        actor: "system",
        method: "manual_wallet",
      }),
    ).toMatchObject({ ok: false, code: "guard_failed" });
    expect(
      checkPaymentTransition({
        from: "awaiting_review",
        to: "confirmed",
        actor: "system",
        method: "manual_wallet",
        facts: { proofChecksPassed: true },
      }),
    ).toMatchObject({ ok: false, code: "guard_failed" });
  });
  it("COD: confirmed only when delivered AND the cash is recorded, as merchant_confirmed; never at creation", () => {
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "confirmed",
        actor: "merchant",
        method: "cod",
        facts: { delivered: true, cashRecorded: true },
      }),
    ).toEqual({
      ok: true,
      rule: "cash_collected_or_provider_confirmed",
      verification: "merchant_confirmed",
    });
    for (const facts of [
      {},
      { delivered: true },
      { cashRecorded: true },
      { delivered: false, cashRecorded: true },
    ])
      expect(ok({ from: "pending", to: "confirmed", actor: "system", method: "cod", facts })).toBe(
        false,
      );
    expect(
      ok({
        from: null,
        to: "confirmed",
        actor: "system",
        method: "cod",
        facts: { delivered: true, cashRecorded: true },
      }),
    ).toBe(false);
  });
  it("gateway link: only the system, after our own read of the provider, confirms; the merchant cannot", () => {
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "confirmed",
        actor: "system",
        method: "gateway_link",
        facts: { providerConfirmed: true },
      }),
    ).toMatchObject({ ok: true, verification: "provider_confirmed" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "confirmed",
        actor: "system",
        method: "gateway_link",
      }),
    ).toMatchObject({ ok: false, code: "guard_failed" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "confirmed",
        actor: "merchant",
        method: "gateway_link",
        facts: { providerConfirmed: true },
      }),
    ).toMatchObject({ ok: false, code: "actor_not_allowed" });
    expect(
      checkPaymentTransition({
        from: "pending",
        to: "authorized",
        actor: "system",
        method: "gateway_link",
        facts: { providerConfirmed: true },
      }),
    ).toMatchObject({ ok: true, verification: "provider_confirmed" });
    expect(ok({ from: "pending", to: "authorized", actor: "system", method: "gateway_link" })).toBe(
      false,
    );
    expect(
      checkPaymentTransition({
        from: "authorized",
        to: "confirmed",
        actor: "system",
        method: "gateway_link",
        facts: { providerConfirmed: true },
      }),
    ).toMatchObject({ ok: true, rule: "captured" });
    expect(
      ok({ from: "authorized", to: "confirmed", actor: "system", method: "gateway_link" }),
    ).toBe(false);
  });
  it("whenever a payment becomes confirmed, the level is a proof level, for every method and actor that can do it", () => {
    for (const t of PAYMENT_TRANSITIONS.filter((x) => x.to === "confirmed"))
      for (const method of t.methods)
        for (const actor of t.actors) {
          const v = checkPaymentTransition({
            from: t.from,
            to: "confirmed",
            actor,
            method,
            facts: { delivered: true, cashRecorded: true, providerConfirmed: true },
          });
          if (v.ok)
            expect(
              v.verification === "unchanged"
                ? false
                : ["provider_confirmed", "merchant_confirmed"].includes(v.verification),
              `${t.from}/${method}/${actor}`,
            ).toBe(true);
        }
  });
  it("refunds need an approved refund record and are the system's", () => {
    expect(
      checkPaymentTransition({
        from: "confirmed",
        to: "partially_refunded",
        actor: "system",
        method: "cod",
        facts: { refundApproved: true },
      }),
    ).toMatchObject({ ok: true, verification: "unchanged" });
    expect(
      checkPaymentTransition({
        from: "confirmed",
        to: "refunded",
        actor: "system",
        method: "gateway_link",
      }),
    ).toMatchObject({ ok: false, code: "guard_failed" });
    expect(
      checkPaymentTransition({
        from: "confirmed",
        to: "refunded",
        actor: "merchant",
        method: "gateway_link",
        facts: { refundApproved: true },
      }),
    ).toMatchObject({ ok: false, code: "actor_not_allowed" });
    expect(
      ok({
        from: "partially_refunded",
        to: "refunded",
        actor: "system",
        method: "manual_wallet",
        facts: { refundApproved: true },
      }),
    ).toBe(true);
    expect(
      ok({
        from: "pending",
        to: "refunded",
        actor: "system",
        method: "cod",
        facts: { refundApproved: true },
      }),
    ).toBe(false);
  });
  it("a failure or a cancellation needs a real reason", () => {
    for (const [from, to, method] of [
      ["pending", "cancelled", "cod"],
      ["awaiting_review", "failed", "manual_wallet"],
      ["pending", "failed", "gateway_link"],
    ] as const) {
      for (const r of [undefined, "", "  "])
        expect(
          checkPaymentTransition({
            from,
            to,
            actor: "system",
            method,
            ...(r === undefined ? {} : { reason: r }),
          }),
          `${from}>${to}`,
        ).toMatchObject({ ok: false, code: "reason_required" });
      expect(ok({ from, to, actor: "system", method, reason })).toBe(true);
    }
  });
  it("the verdict carries the allowed next statuses for this method", () => {
    expect(
      checkPaymentTransition({ from: "pending", to: "refunded", actor: "system", method: "cod" }),
    ).toEqual({ ok: false, code: "invalid_transition", allowed: ["confirmed", "cancelled"] });
    expect(
      checkPaymentTransition({ from: null, to: "confirmed", actor: "system", method: "cod" }),
    ).toMatchObject({ ok: false, allowed: ["pending"] });
  });
  it("a final payment cannot move, whoever asks", () => {
    for (const from of ["failed", "cancelled", "refunded"] as const)
      for (const to of PAYMENT_STATUSES)
        for (const method of PAYMENT_METHODS)
          for (const actor of PAYMENT_ACTORS)
            expect(ok({ from, to, actor, ...all(method) }), `${from}>${to}`).toBe(false);
  });
});
