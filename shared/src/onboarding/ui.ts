import { majorTextToMinor, minorToMajorText } from "./amount.js";
import {
  AI_PROVIDER_OPTIONS,
  CHANNEL_OPTIONS,
  DELIVERY_OPTIONS,
  NOTIFICATION_OPTIONS,
  PAYMENT_OPTIONS,
} from "./spec.js";
import type { OnboardingStep } from "./spec.js";

/**
 * Pure helpers that web and mobile share to draw the wizard, so both behave the same (brief 3.10).
 * Nothing here talks to the server.
 */

/** The option list of each choice step. Labels are translation keys `onboarding.options.<value>`. */
export const STEP_OPTIONS = {
  channels: CHANNEL_OPTIONS,
  payments: PAYMENT_OPTIONS,
  delivery: DELIVERY_OPTIONS,
  notifications: NOTIFICATION_OPTIONS,
  ai: AI_PROVIDER_OPTIONS,
} as const;

/** Which field of a multi-choice answer holds the list. */
export const CHOICE_FIELD = {
  channels: "channels",
  payments: "methods",
  delivery: "methods",
  notifications: "channels",
} as const;

/** "Decide later" cannot be combined with real choices. */
export const EXCLUSIVE_OPTION: Partial<Record<OnboardingStep, string>> = {
  channels: "decide_later",
  payments: "decide_later",
};

/** Ticks or unticks one option. Choosing the exclusive option clears the others; choosing another clears the exclusive one. */
export function toggleChoice(
  current: readonly string[],
  value: string,
  exclusive?: string,
): string[] {
  if (current.includes(value)) return current.filter((v) => v !== value);
  if (exclusive !== undefined && value === exclusive) return [value];
  return [...current.filter((v) => v !== exclusive), value];
}

/**
 * What a step shows when there is neither a saved answer nor a default: nothing chosen. It is only a draft (it may not
 * pass validation yet); the server never receives it unless the merchant presses Next.
 */
export function emptyAnswer(step: OnboardingStep): Record<string, unknown> {
  switch (step) {
    case "languages":
      return { dashboard_language: "en", customer_languages: [] };
    case "currency":
      return { currency: "" };
    case "channels":
      return { channels: [] };
    case "payments":
    case "delivery":
      return { methods: [] };
    case "ordering":
      return { mode: "automatic", auto_limit_minor: null };
    case "ai":
      return { provider: "openai" };
    case "notifications":
      return { channels: [] };
    case "retention":
      return { retention_chat_days: 365, retention_media_days: 90, ai_memory_days: 365 };
    case "terms":
      return { terms: false, privacy: false };
  }
}

/**
 * A random key for one create-shop attempt (brief item 23). It only has to be unique per person, not secret, so a plain
 * random UUID shape is enough and works on every device (older phones have no crypto.randomUUID).
 */
export function newIdempotencyKey(random: () => number = Math.random): string {
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join("");
  const variant = (8 + Math.floor(random() * 4)).toString(16);
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

/**
 * The ordering answer from what a person typed: the amount box holds a plain amount in the shop's currency ("5000").
 * Approval mode needs no amount. Shared by the wizard and Settings screens.
 */
export function orderingFromDraft(
  draft: { mode?: unknown; auto_limit_minor?: unknown },
  amountText: string | null,
  currency: string,
):
  | { ok: true; value: { mode: "automatic" | "approval"; auto_limit_minor: number | null } }
  | { ok: false } {
  if (draft.mode === "approval")
    return { ok: true, value: { mode: "approval", auto_limit_minor: null } };
  if (draft.mode !== "automatic") return { ok: false };
  const text =
    amountText ??
    (typeof draft.auto_limit_minor === "number"
      ? minorToMajorText(draft.auto_limit_minor, currency)
      : "");
  const minor = majorTextToMinor(text, currency);
  return minor === null
    ? { ok: false }
    : { ok: true, value: { mode: "automatic", auto_limit_minor: minor } };
}
