import {
  adminOverrideRequestSchema,
  adminPlanSaveRequestSchema,
  adminShopPlanQuerySchema,
  adminShopUsageQuerySchema,
  adminSubscriptionRequestSchema,
  adminTopupRequestSchema,
  METER_KEYS,
  type AdminPlanList,
  type AdminShopPlanList,
  type BillingState,
} from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "../platform-admin/service.js";
import { limitFor, nearLimit, planInForce, type Limits, type MeterKey, type SubscriptionStatus } from "./plan-rules.js";

export interface BillingService {
  state(userId: string, shopId: string): Promise<BillingState>;
  adminPlans(userId: string): Promise<AdminPlanList>;
  adminSavePlan(userId: string, body: unknown): Promise<void>;
  adminShops(userId: string, query: unknown): Promise<AdminShopPlanList>;
  adminSetSubscription(userId: string, body: unknown): Promise<void>;
  adminSetOverride(userId: string, body: unknown): Promise<void>;
  adminAddTopup(userId: string, body: unknown): Promise<void>;
  adminShopUsage(userId: string, query: unknown): Promise<BillingState>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableBillingService: BillingService = { state: down, adminPlans: down, adminSavePlan: down, adminShops: down, adminSetSubscription: down, adminSetOverride: down, adminAddTopup: down, adminShopUsage: down };

type PlanRow = { code: string; name: string; limits: Limits; status: SubscriptionStatus | null; grace_until: Date | string | null; period_start: Date | string; period_end: Date | string | null; trial_ends: Date | string | null };
type ShopRow = { shop_id: string; shop_name: string; created_at: Date | string; plan_code: string | null; status: SubscriptionStatus | null; current_period_start: Date | string | null; current_period_end: Date | string | null; grace_until: Date | string | null; overrides: Limits };

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(422, "validation_error", "Validation failed");
  return r.data;
}

/** Reads only: nothing is counted here. Must pick the plan and the period the same way as consumeUsage (usage.ts). */
export async function readBillingState(q: Queryable, shopId: string, enforced: boolean, nowMs: number): Promise<BillingState> {
  const { rows } = await q.query<PlanRow>(
    `select p.code, p.name, p.limits, s.status, s.grace_until, coalesce(s.current_period_start, h.created_at) as period_start,
            s.current_period_end as period_end, case when s.shop_id is null then h.created_at + make_interval(days => p.trial_days) end as trial_ends
       from (select created_at from public.shops where id = $1) h
       left join public.subscriptions s on s.shop_id = $1
       join public.plans p on p.code = coalesce(s.plan_code, 'trial')`,
    [shopId],
  );
  const plan = rows[0];
  if (!plan) return { enforced, in_force: false, plan: null, status: null, ends_at: null, meters: [] };

  const overrides = await q.query<{ meter_key: MeterKey; max_per_period: number | null }>("select meter_key, max_per_period from public.shop_limit_overrides where shop_id = $1", [shopId]);
  const used = await q.query<{ meter_key: MeterKey; quantity: number }>("select meter_key, quantity from public.usage_rollups where shop_id = $1 and period_start = $2", [shopId, plan.period_start]);
  const topups = await q.query<{ meter_key: MeterKey; balance?: number }>("select meter_key, balance from public.usage_topups where shop_id = $1", [shopId]);
  return buildBillingState(
    plan,
    Object.fromEntries(overrides.rows.map((r) => [r.meter_key, r.max_per_period])),
    Object.fromEntries(used.rows.map((r) => [r.meter_key, r.quantity])),
    Object.fromEntries(topups.rows.map((r) => [r.meter_key, r.balance ?? 0])),
    enforced,
    nowMs,
  );
}

type Counts = Partial<Record<MeterKey, number>>;

/** The one calculation behind the shop's own view and the staff view. */
function buildBillingState(plan: Omit<PlanRow, "period_start">, own: Limits, counted: Counts, extra: Counts, enforced: boolean, nowMs: number): BillingState {
  const inForce = plan.status === null
    ? plan.trial_ends !== null && nowMs < new Date(plan.trial_ends).getTime()
    : planInForce({ status: plan.status, graceUntilMs: plan.grace_until === null ? null : new Date(plan.grace_until).getTime(), periodEndMs: plan.period_end === null ? null : new Date(plan.period_end).getTime() }, nowMs);
  return {
    enforced,
    in_force: inForce,
    plan: { code: plan.code, name: plan.name },
    status: plan.status,
    ends_at: iso(plan.status === null ? plan.trial_ends : plan.period_end),
    meters: METER_KEYS.map((meter) => {
      const limit = limitFor(plan.limits, own, meter);
      const raw = counted[meter] ?? 0;
      // Voice is stored in seconds; the limit is in minutes.
      const amount = meter === "voice_minute" ? Math.ceil((raw / 60) * 10) / 10 : raw;
      const left = extra[meter] ?? 0;
      return { meter, used: amount, limit, near_limit: nearLimit(amount, limit), extra: meter === "voice_minute" ? Math.floor((left / 60) * 10) / 10 : left };
    }),
  };
}

export function createBillingService(deps: { tx: Pick<TxRunner, "inShopTx" | "inUserTx">; enforced: boolean; now?: () => number }): BillingService {
  const { tx, enforced } = deps;
  const now = deps.now ?? Date.now;
  const admin = async <T>(userId: string, run: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await tx.inUserTx(userId, run);
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  return {
    state: (userId, shopId) => tx.inShopTx(userId, shopId, (q) => readBillingState(q, shopId, enforced, now())),
    adminPlans: (userId) => admin(userId, async (q) => ({ plans: (await q.query<AdminPlanList["plans"][number]>("select code, name, limits, trial_days, active from private.admin_list_plans()")).rows })),
    async adminSavePlan(userId, body) {
      const p = parse(adminPlanSaveRequestSchema, body);
      await admin(userId, (q) => q.query("select private.admin_save_plan($1, $2, $3::jsonb, $4, $5, $6)", [p.code, p.name, JSON.stringify(p.limits), p.trial_days, p.active, p.reason]));
    },
    async adminShops(userId, query) {
      const { q: search } = parse(adminShopPlanQuerySchema, query);
      return admin(userId, async (q) => {
        const { rows } = await q.query<ShopRow>("select * from private.admin_list_shop_plans($1)", [search ?? null]);
        return {
          shops: rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString(), current_period_start: iso(r.current_period_start), current_period_end: iso(r.current_period_end), grace_until: iso(r.grace_until) })),
        };
      });
    },
    async adminSetSubscription(userId, body) {
      const s = parse(adminSubscriptionRequestSchema, body);
      await admin(userId, (q) => q.query("select private.admin_set_subscription($1, $2, $3, $4, $5, $6, $7)", [s.shop_id, s.plan_code, s.status, s.current_period_start, s.current_period_end, s.grace_until, s.reason]));
    },
    async adminShopUsage(userId, query) {
      const { shop_id } = parse(adminShopUsageQuerySchema, query);
      return admin(userId, async (q) => {
        const { rows } = await q.query<Omit<PlanRow, "period_start"> & { overrides: Limits; used: Counts; extra: Counts }>("select * from private.admin_shop_usage($1)", [shop_id]);
        const r = rows[0];
        if (!r) return { enforced, in_force: false, plan: null, status: null, ends_at: null, meters: [] };
        return buildBillingState(r, r.overrides, r.used, r.extra, enforced, now());
      });
    },
    async adminAddTopup(userId, body) {
      const top = parse(adminTopupRequestSchema, body);
      await admin(userId, (q) => q.query("select private.admin_add_topup($1, $2, $3, $4)", [top.shop_id, top.meter, top.units, top.reason]));
    },
    async adminSetOverride(userId, body) {
      const o = parse(adminOverrideRequestSchema, body);
      await admin(userId, (q) => q.query("select private.admin_set_limit_override($1, $2, $3, $4, $5)", [o.shop_id, o.meter, o.action === "set" ? o.max : null, o.action === "clear", o.reason]));
    },
  };
}
