import { describe, expect, it } from "vitest";
import { ONBOARDING_STEPS, onboardingSchemas } from "./spec.js";
import {
  CHOICE_FIELD,
  EXCLUSIVE_OPTION,
  STEP_OPTIONS,
  emptyAnswer,
  newIdempotencyKey,
  orderingFromDraft,
  toggleChoice,
} from "./ui.js";

describe("toggleChoice", () => {
  it("ticks and unticks", () => {
    expect(toggleChoice(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleChoice(["a", "b"], "a")).toEqual(["b"]);
  });
  it("'decide later' replaces everything, and any real choice removes it", () => {
    expect(toggleChoice(["whatsapp", "email"], "decide_later", "decide_later")).toEqual([
      "decide_later",
    ]);
    expect(toggleChoice(["decide_later"], "whatsapp", "decide_later")).toEqual(["whatsapp"]);
    expect(toggleChoice(["decide_later"], "decide_later", "decide_later")).toEqual([]);
  });
  it("without an exclusive option nothing is special", () => {
    expect(toggleChoice(["own_riders"], "couriers")).toEqual(["own_riders", "couriers"]);
  });
});

describe("step tables", () => {
  it("every choice step lists real options and a real answer field", () => {
    for (const [step, field] of Object.entries(CHOICE_FIELD)) {
      expect(STEP_OPTIONS[step as keyof typeof STEP_OPTIONS].length).toBeGreaterThan(0);
      const shape = (
        onboardingSchemas[step as keyof typeof CHOICE_FIELD] as unknown as {
          shape: Record<string, unknown>;
        }
      ).shape;
      expect(Object.keys(shape)).toContain(field);
    }
  });
  it("the exclusive option is a real option of its step", () => {
    for (const [step, ex] of Object.entries(EXCLUSIVE_OPTION)) {
      expect(
        (STEP_OPTIONS[step as keyof typeof STEP_OPTIONS] as readonly string[]).includes(
          ex as string,
        ),
      ).toBe(true);
    }
  });
});

describe("emptyAnswer", () => {
  it("exists for every step, and an untouched terms draft is NOT acceptable", () => {
    for (const step of ONBOARDING_STEPS) expect(typeof emptyAnswer(step)).toBe("object");
    expect(onboardingSchemas.terms.safeParse(emptyAnswer("terms")).success).toBe(false);
    expect(onboardingSchemas.payments.safeParse(emptyAnswer("payments")).success).toBe(false);
    expect(onboardingSchemas.channels.safeParse(emptyAnswer("channels")).success).toBe(false);
  });
});

describe("newIdempotencyKey", () => {
  it("looks like a version 4 UUID and differs between calls", () => {
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).toMatch(re);
    expect(b).toMatch(re);
    expect(a).not.toBe(b);
  });
});

describe("orderingFromDraft", () => {
  it("approval needs no amount and drops any limit", () => {
    expect(orderingFromDraft({ mode: "approval", auto_limit_minor: 100 }, null, "PKR")).toEqual({
      ok: true,
      value: { mode: "approval", auto_limit_minor: null },
    });
  });
  it("automatic reads the typed amount, or the saved limit when nothing was typed", () => {
    expect(orderingFromDraft({ mode: "automatic" }, "5000", "PKR")).toEqual({
      ok: true,
      value: { mode: "automatic", auto_limit_minor: 500000 },
    });
    expect(orderingFromDraft({ mode: "automatic", auto_limit_minor: 500050 }, null, "PKR")).toEqual(
      { ok: true, value: { mode: "automatic", auto_limit_minor: 500050 } },
    );
  });
  it("refuses an empty, wrong or missing amount and an unknown mode", () => {
    for (const [d, t] of [
      [{ mode: "automatic" }, ""],
      [{ mode: "automatic" }, "abc"],
      [{ mode: "automatic" }, "0"],
      [{ mode: "automatic", auto_limit_minor: null }, null],
      [{ mode: "manual" }, "5"],
      [{}, "5"],
    ] as const) {
      expect(orderingFromDraft(d, t, "PKR").ok).toBe(false);
    }
  });
});
