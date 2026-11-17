import { describe, expect, it } from "vitest";
import { COUNTRIES } from "../registry/countries.js";
import { DEFAULT_RETENTION } from "../schemas/privacy.js";
import {
  EXPLICIT_STEPS,
  ONBOARDING_STEPS,
  firstOpenStep,
  getOnboardingDefaults,
  isExplicitStep,
  nextStep,
  onboardingSchemas,
  previousStep,
  resolveAnswers,
  stepNumber,
  validateOnboardingAnswer,
} from "./spec.js";
import type { OnboardingContext } from "./spec.js";

const PK: OnboardingContext = { country: "PK", currency: "PKR", language: "ur" };

describe("steps", () => {
  it("every step has a schema, and the explicit steps are exactly connecting accounts, payment details and terms", () => {
    expect(Object.keys(onboardingSchemas).sort()).toEqual([...ONBOARDING_STEPS].sort());
    expect([...EXPLICIT_STEPS]).toEqual(["channels", "payments", "terms"]);
    expect(isExplicitStep("terms")).toBe(true);
    expect(isExplicitStep("ai")).toBe(false);
  });
  it("navigation helpers walk the list", () => {
    expect(stepNumber("languages")).toBe(1);
    expect(stepNumber("terms")).toBe(ONBOARDING_STEPS.length);
    expect(previousStep("languages")).toBeNull();
    expect(nextStep("terms")).toBeNull();
    expect(nextStep("languages")).toBe("currency");
    expect(previousStep("currency")).toBe("languages");
  });
  it("firstOpenStep is the first without a saved answer", () => {
    expect(firstOpenStep({})).toBe("languages");
    expect(firstOpenStep({ languages: {}, currency: {} })).toBe("channels");
    expect(firstOpenStep(Object.fromEntries(ONBOARDING_STEPS.map((s) => [s, {}])))).toBeNull();
  });
});

describe("defaults (brief 3.8)", () => {
  const d = getOnboardingDefaults(PK);
  it("come from the country pack", () => {
    expect(d.currency).toEqual({ currency: "PKR" });
    expect(d.languages).toEqual({ dashboard_language: "ur", customer_languages: ["ur"] });
    expect(d.ordering).toEqual({ mode: "automatic", auto_limit_minor: 500000 });
    expect(d.payments).toEqual({ methods: ["cash_on_delivery"] });
    expect(d.retention).toEqual(DEFAULT_RETENTION);
  });
  it("pre-select ChatDukan's own website chat and never an outside account", () => {
    expect(d.channels).toEqual({ channels: ["website_chat"] });
    expect(d.notifications?.channels).not.toContain("whatsapp");
    expect(d.notifications?.channels).not.toContain("sms");
  });
  it("never accept the terms for the merchant", () => {
    expect(d.terms).toBeNull();
  });
  it("every default (that exists) passes its own schema and its own context checks, for every country", () => {
    for (const c of COUNTRIES) {
      const ctx: OnboardingContext = {
        country: c.code,
        currency: c.currency,
        language: c.defaultLanguage,
      };
      const defaults = getOnboardingDefaults(ctx);
      for (const step of ONBOARDING_STEPS) {
        const a = defaults[step];
        if (a === null) continue;
        const r = validateOnboardingAnswer(step, a, ctx);
        expect(r.ok, `${c.code} ${step} ${JSON.stringify(r)}`).toBe(true);
      }
    }
  });
  it("a language without UI translations falls back to English for the dashboard", () => {
    const d2 = getOnboardingDefaults({ country: "FR", currency: "EUR", language: "fr" });
    expect(d2.languages?.dashboard_language).toBe("en");
  });
});

describe("validateOnboardingAnswer", () => {
  it("accepts good answers", () => {
    expect(
      validateOnboardingAnswer("channels", { channels: ["website_chat", "whatsapp"] }, PK).ok,
    ).toBe(true);
    expect(
      validateOnboardingAnswer("ordering", { mode: "approval", auto_limit_minor: null }, PK).ok,
    ).toBe(true);
    expect(validateOnboardingAnswer("terms", { terms: true, privacy: true }, PK).ok).toBe(true);
  });
  const bad: [string, Parameters<typeof validateOnboardingAnswer>[0], unknown][] = [
    ["an empty channel list", "channels", { channels: [] }],
    [
      "decide later together with another channel",
      "channels",
      { channels: ["decide_later", "whatsapp"] },
    ],
    ["a duplicate", "delivery", { methods: ["own_riders", "own_riders"] }],
    ["an unknown option", "ai", { provider: "skynet" }],
    ["unknown fields", "ai", { provider: "openai", shop_id: "x" }],
    ["automatic orders without a limit", "ordering", { mode: "automatic", auto_limit_minor: null }],
    ["a limit on approval mode", "ordering", { mode: "approval", auto_limit_minor: 100 }],
    ["a zero or fractional limit", "ordering", { mode: "automatic", auto_limit_minor: 0 }],
    ["a huge limit", "ordering", { mode: "automatic", auto_limit_minor: 2_000_000_000 }],
    ["terms not accepted", "terms", { terms: true, privacy: false }],
    ["terms as text", "terms", { terms: "yes", privacy: true }],
    ["retention outside the lists", "retention", { ...DEFAULT_RETENTION, retention_chat_days: 30 }],
    ["an unknown currency", "currency", { currency: "XXX" }],
    [
      "a customer language the country does not offer",
      "languages",
      { dashboard_language: "en", customer_languages: ["fr"] },
    ],
    [
      "a dashboard language without translations",
      "languages",
      { dashboard_language: "fr", customer_languages: ["ur"] },
    ],
  ];
  for (const [name, step, answer] of bad) {
    it(`refuses ${name}`, () => {
      expect(validateOnboardingAnswer(step, answer, PK).ok).toBe(false);
    });
  }
  it("reports the field in the path", () => {
    const r = validateOnboardingAnswer(
      "languages",
      { dashboard_language: "en", customer_languages: ["fr"] },
      PK,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]?.path).toBe("customer_languages");
  });
});

describe("resolveAnswers", () => {
  const explicit = {
    channels: { channels: ["website_chat"] },
    payments: { methods: ["cash_on_delivery"] },
    terms: { terms: true, privacy: true },
  };
  it("fills defaults for default-able steps and reports unanswered explicit steps", () => {
    const r = resolveAnswers({}, PK);
    expect(r.missing).toEqual(["channels", "payments", "terms"]);
    expect(r.answers.ai).toEqual({ provider: "openai" });
  });
  it("is complete when the explicit steps are answered", () => {
    const r = resolveAnswers(explicit, PK);
    expect(r.missing).toEqual([]);
    expect(Object.keys(r.answers).sort()).toEqual([...ONBOARDING_STEPS].sort());
  });
  it("keeps the merchant's answer over the default, and flags a saved answer that is no longer valid", () => {
    const r = resolveAnswers(
      { ...explicit, ai: { provider: "google" }, delivery: { methods: [] } },
      PK,
    );
    expect(r.answers.ai).toEqual({ provider: "google" });
    expect(r.missing).toEqual(["delivery"]);
  });
  it("reports a step with no default (country without an automatic limit) instead of inventing one", () => {
    const noLimit: OnboardingContext = { country: "ZZ", currency: "PKR", language: "ur" };
    expect(getOnboardingDefaults(noLimit).ordering).toBeNull();
    expect(resolveAnswers(explicit, noLimit).missing).toContain("ordering");
  });
});
