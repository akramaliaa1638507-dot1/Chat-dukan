import { z } from "zod";
import { getCountry } from "../registry/countries.js";
import { isCurrencyCode } from "../registry/currencies.js";
import { getMerchantDefaults } from "../registry/defaults.js";
import { UI_LANGUAGES } from "../registry/languages.js";
import { DEFAULT_RETENTION, retentionSettingsSchema } from "../schemas/privacy.js";

/**
 * The onboarding wizard as DATA (brief 3.8, phase 10). One list of steps, one schema per step, one function that
 * computes the defaults. The backend validates with it, web and mobile draw it, so they can never disagree.
 * Rules: one question per step; every step has its default already chosen, so "Next" through everything works;
 * EXCEPT the steps in EXPLICIT_STEPS (connecting accounts, payment details, terms and privacy): they are never
 * chosen for the merchant, the merchant must act on them and the server refuses to finish without a saved answer.
 * Nothing here collects an account number, token or password.
 */

export const ONBOARDING_STEPS = [
  "languages",
  "currency",
  "channels",
  "payments",
  "ordering",
  "delivery",
  "ai",
  "notifications",
  "retention",
  "terms",
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export const onboardingStepSchema = z.enum(ONBOARDING_STEPS);

export const EXPLICIT_STEPS: readonly OnboardingStep[] = ["channels", "payments", "terms"];
export const isExplicitStep = (s: OnboardingStep): boolean => EXPLICIT_STEPS.includes(s);

/** Texts the merchant accepts. The real legal texts do not exist yet (brief 3.1): these are draft version labels. */
export const LEGAL_TEXT_VERSIONS = { terms: "terms-draft-1", privacy: "privacy-draft-1" } as const;

export const CHANNEL_OPTIONS = [
  "website_chat",
  "whatsapp",
  "instagram",
  "facebook",
  "telegram",
  "email",
  "sms",
  "decide_later",
] as const;
export const PAYMENT_OPTIONS = [
  "cash_on_delivery",
  "own_gateway",
  "mobile_wallet",
  "bank_transfer",
  "decide_later",
] as const;
export const DELIVERY_OPTIONS = ["own_riders", "couriers"] as const;
export const AI_PROVIDER_OPTIONS = ["openai", "anthropic", "google"] as const;
export const NOTIFICATION_OPTIONS = ["web", "email", "whatsapp", "sms"] as const;
export const ORDER_MODE_OPTIONS = ["automatic", "approval"] as const;

/** Largest automatic order value accepted, in minor units (sanity limit, not a business rule). */
export const MAX_AUTO_LIMIT_MINOR = 1_000_000_000;

const unique = (a: readonly unknown[]) => new Set(a).size === a.length;
const choice = <T extends readonly [string, ...string[]]>(values: T, exclusive?: string) =>
  z
    .array(z.enum(values))
    .min(1)
    .max(values.length)
    .refine(unique, { message: "Duplicate choice" })
    .refine((a) => exclusive === undefined || !a.includes(exclusive as never) || a.length === 1, {
      message: "This choice cannot be combined with others",
    });

export const onboardingSchemas = {
  languages: z
    .object({
      dashboard_language: z.string().min(2).max(16),
      customer_languages: z
        .array(z.string().min(2).max(16))
        .min(1)
        .max(10)
        .refine(unique, { message: "Duplicate language" }),
    })
    .strict(),
  currency: z.object({ currency: z.string().length(3) }).strict(),
  channels: z.object({ channels: choice(CHANNEL_OPTIONS, "decide_later") }).strict(),
  payments: z.object({ methods: choice(PAYMENT_OPTIONS, "decide_later") }).strict(),
  ordering: z
    .object({
      mode: z.enum(ORDER_MODE_OPTIONS),
      auto_limit_minor: z.number().int().min(1).max(MAX_AUTO_LIMIT_MINOR).nullable(),
    })
    .strict()
    .refine((v) => (v.mode === "automatic") === (v.auto_limit_minor !== null), {
      message: "An automatic limit is needed for automatic orders, and only for them",
      path: ["auto_limit_minor"],
    }),
  delivery: z.object({ methods: choice(DELIVERY_OPTIONS) }).strict(),
  ai: z.object({ provider: z.enum(AI_PROVIDER_OPTIONS) }).strict(),
  notifications: z.object({ channels: choice(NOTIFICATION_OPTIONS) }).strict(),
  retention: retentionSettingsSchema.strict(),
  terms: z.object({ terms: z.literal(true), privacy: z.literal(true) }).strict(),
} as const;

export type OnboardingAnswers = { [K in OnboardingStep]: z.infer<(typeof onboardingSchemas)[K]> };

/** What the wizard needs to know about the shop (all verified server side at shop creation). */
export interface OnboardingContext {
  country: string;
  currency: string;
  language: string;
}

export type ValidationResult =
  { ok: true; value: unknown } | { ok: false; errors: { path: string; message: string }[] };

/** Shape check plus the checks that need the shop (languages of the country, known currency). */
export function validateOnboardingAnswer(
  step: OnboardingStep,
  raw: unknown,
  ctx: OnboardingContext,
): ValidationResult {
  const parsed = onboardingSchemas[step].safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => ({
        path: i.path.map(String).join("."),
        message: i.message,
      })),
    };
  }
  const value = parsed.data as Record<string, unknown>;
  const errors: { path: string; message: string }[] = [];
  if (step === "languages") {
    const v = parsed.data as OnboardingAnswers["languages"];
    if (!UI_LANGUAGES.some((l) => l.code === v.dashboard_language))
      errors.push({ path: "dashboard_language", message: "Not available in the app yet" });
    const allowed = getCountry(ctx.country)?.languages ?? [];
    for (const code of v.customer_languages)
      if (!allowed.includes(code))
        errors.push({
          path: "customer_languages",
          message: `${code} is not offered for this country`,
        });
  }
  if (step === "currency" && !isCurrencyCode(String(value["currency"])))
    errors.push({ path: "currency", message: "Unknown currency" });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: parsed.data };
}

/**
 * The answer each step starts with, or null when there is nothing safe to pre-select (explicit steps with nothing to
 * choose for the merchant, or a country pack without a default). Computed from the country pack (brief 3.8).
 */
export function getOnboardingDefaults(ctx: OnboardingContext): {
  [K in OnboardingStep]: OnboardingAnswers[K] | null;
} {
  const pack = getMerchantDefaults(ctx.country);
  const customerLanguage = pack?.language ?? ctx.language;
  const dashboard = UI_LANGUAGES.some((l) => l.code === ctx.language) ? ctx.language : "en";
  const limit = pack?.autoOrderValueLimit?.amount_minor ?? null;
  return {
    languages: { dashboard_language: dashboard, customer_languages: [customerLanguage] },
    currency: { currency: pack?.currency ?? ctx.currency },
    // ChatDukan's own website chat is pre-selected (brief 3.8). Anything that connects an outside account is not.
    channels: { channels: ["website_chat"] },
    payments: pack?.cod ? { methods: ["cash_on_delivery"] } : null,
    ordering: limit === null ? null : { mode: "automatic", auto_limit_minor: limit },
    delivery: { methods: ["own_riders", "couriers"] },
    ai: { provider: "openai" },
    notifications: { channels: ["web", "email"] },
    retention: { ...DEFAULT_RETENTION },
    terms: null,
  };
}

export interface ResolvedAnswers {
  answers: Partial<OnboardingAnswers>;
  /** Steps that still need the merchant: unanswered explicit steps, or steps with no usable default. */
  missing: OnboardingStep[];
}

/**
 * Used when the wizard is finished: every saved answer is checked again; a step that was never answered takes its default,
 * unless it is an explicit step (never chosen for the merchant) or has no default.
 */
export function resolveAnswers(
  saved: Partial<Record<string, unknown>>,
  ctx: OnboardingContext,
): ResolvedAnswers {
  const defaults = getOnboardingDefaults(ctx);
  const answers: Record<string, unknown> = {};
  const missing: OnboardingStep[] = [];
  for (const step of ONBOARDING_STEPS) {
    const own = saved[step];
    if (own !== undefined) {
      const r = validateOnboardingAnswer(step, own, ctx);
      if (r.ok) answers[step] = r.value;
      else missing.push(step);
      continue;
    }
    const d = isExplicitStep(step) ? null : defaults[step];
    const r = d === null ? null : validateOnboardingAnswer(step, d, ctx);
    if (r?.ok) answers[step] = r.value;
    else missing.push(step);
  }
  return { answers: answers as Partial<OnboardingAnswers>, missing };
}

/** The step the wizard opens on: the first one without a saved answer, or null when every step has one. */
export function firstOpenStep(saved: Partial<Record<string, unknown>>): OnboardingStep | null {
  return ONBOARDING_STEPS.find((s) => saved[s] === undefined) ?? null;
}

export function stepNumber(step: OnboardingStep): number {
  return ONBOARDING_STEPS.indexOf(step) + 1;
}

export function nextStep(step: OnboardingStep): OnboardingStep | null {
  return ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(step) + 1] ?? null;
}

export function previousStep(step: OnboardingStep): OnboardingStep | null {
  return ONBOARDING_STEPS[ONBOARDING_STEPS.indexOf(step) - 1] ?? null;
}
