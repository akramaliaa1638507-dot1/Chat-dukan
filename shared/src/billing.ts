import { z } from "zod";

/** Phase 230: plans and limits, the shop's view and the admin API (docs/23). */
export const METER_KEYS = ["ai_message", "voice_minute", "image_analysis", "template_message", "sms", "assistant_run"] as const;
const meter = z.enum(METER_KEYS);
const status = z.enum(["trialing", "active", "past_due", "grace", "canceled", "expired", "paused"]);
const time = z.string().datetime({ offset: true });
const max = z.number().int().min(0).max(2_000_000_000);
const reason = z.string().trim().min(1).max(300);
const code = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const limits = z.object(Object.fromEntries(METER_KEYS.map((k) => [k, max.nullable().optional()])) as Record<(typeof METER_KEYS)[number], z.ZodOptional<z.ZodNullable<typeof max>>>).strict();

/** `voice_minute` is in minutes here (used may have decimals). limit null: no limit. */
export const billingStateSchema = z.object({
  enforced: z.boolean(),
  in_force: z.boolean(),
  plan: z.object({ code: z.string(), name: z.string() }).strict().nullable(),
  status: status.nullable(), // null: no subscription, the free trial rules apply
  ends_at: time.nullable(),
  meters: z.array(z.object({ meter, used: z.number().min(0), limit: max.nullable(), near_limit: z.boolean() }).strict()),
}).strict();
export type BillingState = z.infer<typeof billingStateSchema>;

export const adminPlanSchema = z.object({ code, name: z.string().trim().min(1).max(60), limits, trial_days: z.number().int().min(0).max(90), active: z.boolean() }).strict();
export const adminPlanListSchema = z.object({ plans: z.array(adminPlanSchema) }).strict();
export type AdminPlanList = z.infer<typeof adminPlanListSchema>;
export const adminPlanSaveRequestSchema = adminPlanSchema.extend({ reason }).strict();

export const adminShopPlanListSchema = z.object({
  shops: z.array(z.object({
    shop_id: z.string().uuid(), shop_name: z.string(), created_at: time, plan_code: z.string().nullable(), status: status.nullable(),
    current_period_start: time.nullable(), current_period_end: time.nullable(), grace_until: time.nullable(), overrides: limits,
  }).strict()),
}).strict();
export type AdminShopPlanList = z.infer<typeof adminShopPlanListSchema>;
export const adminShopPlanQuerySchema = z.object({ q: z.string().trim().min(1).max(100).optional() }).strict();

export const adminSubscriptionRequestSchema = z.object({
  shop_id: z.string().uuid(), plan_code: code, status, current_period_start: time, current_period_end: time, grace_until: time.nullable(), reason,
}).strict().refine((v) => Date.parse(v.current_period_end) > Date.parse(v.current_period_start), { message: "the period must end after it starts", path: ["current_period_end"] });

export const adminOverrideRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set"), shop_id: z.string().uuid(), meter, max: max.nullable(), reason }).strict(),
  z.object({ action: z.literal("clear"), shop_id: z.string().uuid(), meter, reason }).strict(),
]);
export const adminBillingResultSchema = z.object({ saved: z.literal(true) }).strict();

/** Phase 235: buying a plan. The provider shows the price on its own payment page. */
export const billingOffersSchema = z.object({
  available: z.boolean(), // false: online payment is not set up
  has_subscription: z.boolean(), // true: change or cancel through "manage", never a second checkout
  offers: z.array(z.object({ plan_code: code, name: z.string(), limits }).strict()),
}).strict();
export type BillingOffers = z.infer<typeof billingOffersSchema>;
export const billingCheckoutRequestSchema = z.object({ plan_code: code }).strict();
export const billingCheckoutSchema = z.object({ url: z.string().url().startsWith("https://") }).strict();
export const billingManageSchema = z.object({ update_payment_url: z.string().url().startsWith("https://").nullable(), cancel_url: z.string().url().startsWith("https://").nullable() }).strict();

const provider = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
export const adminPriceListSchema = z.object({ prices: z.array(z.object({ provider, price_ref: z.string(), plan_code: code }).strict()) }).strict();
export type AdminPriceList = z.infer<typeof adminPriceListSchema>;
export const adminPriceRequestSchema = z.object({ provider, plan_code: code, price_ref: z.string().trim().min(1).max(200).nullable(), reason }).strict();

/** Phase 238: paying our fee by hand (EasyPaisa, JazzCash, bank). */
const method = z.enum(["easypaisa", "jazzcash", "bank"]);
const claim = z.object({
  id: z.string().uuid(), plan_code: code, method, reference: z.string(), amount_pkr: z.number().int().positive(),
  status: z.enum(["pending", "approved", "rejected"]), note: z.string().nullable(), submitted_at: time,
}).strict();
export const billingManualSchema = z.object({
  instructions: z.string().nullable(), // where to send the money; null: paying by hand is not offered
  plans: z.array(z.object({ plan_code: code, name: z.string() }).strict()),
  claims: z.array(claim),
}).strict();
export type BillingManual = z.infer<typeof billingManualSchema>;
export const billingClaimRequestSchema = z.object({
  plan_code: code, method, reference: z.string().trim().regex(/^[A-Za-z0-9-]{4,60}$/), amount_pkr: z.number().int().min(1).max(100_000_000),
}).strict();
export type BillingClaimRequest = z.infer<typeof billingClaimRequestSchema>;
export const adminClaimListSchema = z.object({ claims: z.array(claim.extend({ shop_id: z.string().uuid(), shop_name: z.string() }).strict()) }).strict();
export type AdminClaimList = z.infer<typeof adminClaimListSchema>;
export const adminClaimDecisionSchema = z.object({ claim_id: z.string().uuid(), approve: z.boolean(), note: reason }).strict();
