import type { KillSwitch, SetBudgetRequest } from "../schemas/ai-limits.js";

/** Money of the AI limits is whole micro-units (millionths of the shop's currency). The screens show and read it in normal units. */
export const MICRO = 1_000_000;
export const AUTO_PAUSE_PREFIX = "auto_pause:";

/** For DISPLAY only (a float is fine here). Falls back to a plain number when the currency code is not known. */
export function formatMicro(micro: number, currency: string | null, locale?: string): string {
  const value = micro / MICRO;
  if (currency) {
    try {
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      }).format(value);
    } catch {
      /* unknown code: plain number below */
    }
  }
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(value);
}

/** "5", "5.5", "0.000001" to micro, exact (no float arithmetic). Anything else, or too big for a safe integer, gives null. */
export function parseMoneyToMicro(text: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  const micro = Number(m[1]) * MICRO + Number((m[2] ?? "").padEnd(6, "0"));
  return Number.isSafeInteger(micro) ? micro : null;
}

/** The text to put into an input for a stored amount (no trailing zeros). */
export function microToInput(micro: number): string {
  const whole = Math.floor(micro / MICRO);
  const frac = String(micro % MICRO)
    .padStart(6, "0")
    .replace(/0+$/, "");
  return frac === "" ? String(whole) : `${whole}.${frac}`;
}

export type BudgetFormError = "money" | "per_call_above_limit" | "steps";
export interface BudgetForm {
  agent_kind: SetBudgetRequest["agent_kind"];
  period: SetBudgetRequest["period"];
  limit: string;
  perCall: string;
  steps: string;
}

/** The request for a budget form, or the first problem. The server checks the same rules again; this only saves a round trip. */
export function buildBudgetRequest(
  f: BudgetForm,
): { ok: true; value: SetBudgetRequest } | { ok: false; error: BudgetFormError } {
  const limit = parseMoneyToMicro(f.limit);
  const perCall = parseMoneyToMicro(f.perCall);
  if (limit === null || perCall === null) return { ok: false, error: "money" };
  if (perCall > limit) return { ok: false, error: "per_call_above_limit" };
  const steps = /^\d{1,2}$/.test(f.steps.trim()) ? Number(f.steps.trim()) : NaN;
  if (!Number.isInteger(steps) || steps < 1 || steps > 50) return { ok: false, error: "steps" };
  return {
    ok: true,
    value: {
      agent_kind: f.agent_kind,
      period: f.period,
      limit_micros: limit,
      max_run_micros: perCall,
      max_steps: steps,
    },
  };
}

export type SwitchTarget = "all" | "customer_chat" | "merchant_assistant";
export interface SwitchView {
  target: SwitchTarget;
  paused: boolean;
  /** Paused by the system itself (phase 33-2B-2), not by a person. */
  byItself: boolean;
  reason: string;
  setAt: string | null;
}

/** One row per place the AI can be paused. A place with no row is running. */
export function switchViews(switches: readonly KillSwitch[]): SwitchView[] {
  const targets: { target: SwitchTarget; kind: KillSwitch["agent_kind"] }[] = [
    { target: "all", kind: null },
    { target: "customer_chat", kind: "customer_chat" },
    { target: "merchant_assistant", kind: "merchant_assistant" },
  ];
  return targets.map(({ target, kind }) => {
    const row = switches.find((s) => s.agent_kind === kind);
    if (row === undefined)
      return { target, paused: false, byItself: false, reason: "", setAt: null };
    const paused = row.state === "blocked";
    return {
      target,
      paused,
      byItself: paused && row.reason.startsWith(AUTO_PAUSE_PREFIX),
      reason: paused ? row.reason : "",
      setAt: row.set_at,
    };
  });
}
