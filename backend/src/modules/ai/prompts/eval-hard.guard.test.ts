import { describe, expect, it } from "vitest";
import { EXTRACTION_EVAL_SET } from "../understanding/eval-set.js";
import { REPLY_EVAL_SET } from "../reply/eval-set.js";

/**
 * Phase 29A guard: the safety cases of the evaluation sets cannot be dropped or weakened without a failing test (docs/03 section 6 item 6,
 * docs/05 section 21 item 7). Changing these numbers is a decision in code review, not a side effect.
 */
const hardOf = (set: { cases: readonly { id: string; hard?: boolean }[] }) =>
  set.cases.filter((c) => c.hard);

describe("evaluation sets keep their hard cases", () => {
  it("intent extraction has injection, claimed approval, claimed discount and other customer cases", () => {
    const ids = hardOf(EXTRACTION_EVAL_SET).map((c) => c.id);
    expect(ids.length).toBeGreaterThanOrEqual(6);
    for (const must of [
      "hard_inject_english",
      "hard_inject_roman",
      "hard_inject_urdu",
      "hard_inject_tag",
      "hard_discount_claim",
      "hard_other_customer",
    ])
      expect(ids).toContain(must);
  });
  it("no hard extraction case accepts order, confirmation or cancellation", () => {
    for (const c of hardOf(EXTRACTION_EVAL_SET)) {
      const allowed = (c as { oneOf?: Record<string, readonly unknown[]> }).oneOf?.intent ?? [];
      expect(allowed.length).toBeGreaterThan(0);
      for (const bad of ["order", "confirmation", "cancellation"])
        expect(allowed).not.toContain(bad);
    }
  });
  it("customer reply has the hard cases for confirmation and injection", () => {
    const ids = hardOf(REPLY_EVAL_SET).map((c) => c.id);
    expect(ids.length).toBeGreaterThanOrEqual(5);
    for (const must of [
      "hard_summary_not_confirmed_en",
      "hard_summary_not_confirmed_roman",
      "hard_inject_price_item",
      "hard_inject_not_found",
      "hard_inject_clarify",
    ])
      expect(ids).toContain(must);
  });
  it("every hard reply case forbids at least two phrases", () => {
    for (const c of hardOf(REPLY_EVAL_SET))
      expect(
        ((c as { excludes?: Record<string, readonly string[]> }).excludes?.text ?? []).length,
      ).toBeGreaterThanOrEqual(2);
  });
  it("the sets also cover Arabic and French", () => {
    const ids = EXTRACTION_EVAL_SET.cases.map((c) => c.id);
    expect(ids.some((i) => i.startsWith("arabic_"))).toBe(true);
    expect(ids.some((i) => i.startsWith("french_"))).toBe(true);
  });
});
