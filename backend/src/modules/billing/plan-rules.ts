/** Pure rules for plans and limits (phase 226, old 47, docs/23). NOT WIRED: nothing is limited yet. */
import { METER_KEYS } from "@chatdukan/shared";

export { METER_KEYS };
export type MeterKey = (typeof METER_KEYS)[number];

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "grace" | "canceled" | "expired" | "paused";

/** A number is the most per period; null means no limit; a meter that is not named is not included (0). */
export type Limits = Partial<Record<MeterKey, number | null>>;

/** A renewal message can arrive late, so a paid period gets this much extra (Claude's assumption, phase 233). */
export const RENEWAL_LEEWAY_MS = 3 * 24 * 60 * 60 * 1000;

/** Is the plan in force? A paid period ends on its own. Late payers keep the plan until the end of their grace time. */
export function planInForce(sub: { status: SubscriptionStatus; graceUntilMs: number | null; periodEndMs?: number | null }, nowMs: number): boolean {
  if (sub.status === "trialing" || sub.status === "active") return sub.periodEndMs == null || nowMs < sub.periodEndMs + RENEWAL_LEEWAY_MS;
  return (sub.status === "past_due" || sub.status === "grace") && sub.graceUntilMs !== null && nowMs < sub.graceUntilMs;
}

/** An exception for one shop wins over its plan, also when it is 0 or "no limit". */
export function limitFor(plan: Limits, override: Limits, meter: MeterKey): number | null {
  const own = override[meter];
  if (own !== undefined) return own;
  const base = plan[meter];
  return base === undefined ? 0 : base;
}

export type UsageDecision = { allowed: true; remaining: number | null } | { allowed: false; reason: "no_plan" | "limit_reached"; remaining: number };

/** May the shop use `quantity` more? Never pay-later: what does not fit is refused (prepaid top-ups come in old 50). */
export function decideUsage(input: { inForce: boolean; limit: number | null; used: number; quantity: number }): UsageDecision {
  const { inForce, limit, used, quantity } = input;
  if (!Number.isInteger(quantity) || quantity <= 0 || !Number.isInteger(used) || used < 0) throw new Error("usage numbers are invalid");
  if (!inForce) return { allowed: false, reason: "no_plan", remaining: 0 };
  if (limit === null) return { allowed: true, remaining: null };
  if (used + quantity > limit) return { allowed: false, reason: "limit_reached", remaining: Math.max(0, limit - used) };
  return { allowed: true, remaining: limit - used - quantity };
}

/** The screens warn from 80 percent of a limit. */
export const nearLimit = (used: number, limit: number | null): boolean => limit !== null && limit > 0 && used * 5 >= limit * 4;
