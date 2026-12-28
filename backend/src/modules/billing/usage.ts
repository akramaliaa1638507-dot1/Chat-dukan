import type { Queryable } from "../../db/pool.js";
import { decideUsage, limitFor, planInForce, type Limits, type MeterKey, type SubscriptionStatus } from "./plan-rules.js";

export class UsageRefused extends Error {
  override readonly name = "UsageRefused";
  constructor(readonly reason: "no_plan" | "limit_reached") {
    super(`usage refused: ${reason}`);
  }
}

type PlanRow = { status: SubscriptionStatus | null; grace_until: Date | string | null; period_end?: Date | string | null; limits: Limits; period_start: Date | string; trial_ends: Date | string | null };

/**
 * Counts `quantity` against the shop's plan, or throws UsageRefused (phase 228, docs/23). MUST run inside the shop's
 * transaction: the throw rolls the record back. The same key is counted once only.
 */
export async function consumeUsage(q: Queryable, input: { shopId: string; meter: MeterKey; quantity: number; key: string; nowMs?: number }): Promise<void> {
  const { shopId, meter, quantity, key } = input;
  const nowMs = input.nowMs ?? Date.now();
  const first = await q.query(
    "insert into public.usage_records (shop_id, idempotency_key, meter_key, quantity) values ($1, $2, $3, $4) on conflict do nothing",
    [shopId, key, meter, quantity],
  );
  if ((first.rowCount ?? 0) === 0) return;

  // A shop with a subscription uses its plan and period; a shop without one uses the trial plan from its first day.
  const { rows } = await q.query<PlanRow>(
    `select s.status, s.grace_until, p.limits, coalesce(s.current_period_start, h.created_at) as period_start, s.current_period_end as period_end,
            case when s.shop_id is null then h.created_at + make_interval(days => p.trial_days) end as trial_ends
       from (select created_at from public.shops where id = $1) h
       left join public.subscriptions s on s.shop_id = $1
       join public.plans p on p.code = coalesce(s.plan_code, 'trial')`,
    [shopId],
  );
  const plan = rows[0];
  const inForce = !!plan && (plan.status === null
    ? plan.trial_ends !== null && nowMs < new Date(plan.trial_ends).getTime()
    : planInForce({ status: plan.status, graceUntilMs: plan.grace_until === null ? null : new Date(plan.grace_until).getTime(), periodEndMs: plan.period_end ? new Date(plan.period_end).getTime() : null }, nowMs));
  if (!plan || !inForce) throw new UsageRefused("no_plan");

  const own = await q.query<{ max_per_period: number | null }>("select max_per_period from public.shop_limit_overrides where shop_id = $1 and meter_key = $2", [shopId, meter]);
  const limit = limitFor(plan.limits, own.rows[0] ? { [meter]: own.rows[0].max_per_period } : {}, meter);
  const at = [shopId, meter, plan.period_start];
  await q.query("insert into public.usage_rollups (shop_id, meter_key, period_start) values ($1, $2, $3) on conflict do nothing", at);
  // The row is locked by this update, so two jobs cannot both take the last one.
  const counted = await q.query<{ quantity: number }>(
    "update public.usage_rollups set quantity = quantity + $4 where shop_id = $1 and meter_key = $2 and period_start = $3 returning quantity",
    [...at, quantity],
  );
  const used = (counted.rows[0]?.quantity ?? 0) - quantity;
  // Voice is counted in SECONDS; the plan's number is in minutes (phase 229).
  const cap = meter === "voice_minute" && limit !== null ? limit * 60 : limit;
  const decision = decideUsage({ inForce, limit: cap, used, quantity });
  if (decision.allowed) return;
  if (decision.reason !== "limit_reached" || cap === null) throw new UsageRefused(decision.reason);

  // Phase 241: the part above the plan's limit comes out of the prepaid balance, or the whole call is refused.
  const over = Math.min(quantity, used + quantity - cap);
  const paid = await q.query("update public.usage_topups set balance = balance - $3 where shop_id = $1 and meter_key = $2 and balance >= $3", [shopId, meter, over]);
  if ((paid.rowCount ?? 0) !== 1) throw new UsageRefused("limit_reached");
}

type InTx = <T>(fn: (q: Queryable) => Promise<T>) => Promise<T>;

/** For worker jobs (phase 229): counts in its own short transaction, before the paid call. False: the plan refuses. */
export type UsageGate = (inTx: InTx, input: Parameters<typeof consumeUsage>[1]) => Promise<boolean>;

export const usageGate: UsageGate = async (inTx, input) => {
  try {
    await inTx((q) => consumeUsage(q, input));
    return true;
  } catch (err) {
    if (err instanceof UsageRefused) return false;
    throw err;
  }
};
