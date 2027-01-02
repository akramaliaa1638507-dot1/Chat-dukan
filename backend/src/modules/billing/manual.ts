/** Phase 238: our fee paid by hand. The shop sends a transaction id; platform staff check the money and approve. */
import { adminClaimDecisionSchema, adminPackSaveRequestSchema, billingClaimRequestSchema, LAUNCH_PRICES, type AdminClaimList, type AdminPackList, type BillingManual } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "../platform-admin/service.js";

export interface BillingManualService {
  state(userId: string, shopId: string): Promise<BillingManual>;
  submit(userId: string, shopId: string, body: unknown): Promise<void>;
  adminClaims(userId: string): Promise<AdminClaimList>;
  adminDecide(userId: string, body: unknown): Promise<void>;
  adminPacks(userId: string): Promise<AdminPackList>;
  adminSavePack(userId: string, body: unknown): Promise<void>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableBillingManualService: BillingManualService = { state: down, submit: down, adminClaims: down, adminDecide: down, adminPacks: down, adminSavePack: down };

type Claim = BillingManual["claims"][number];
const iso = <T extends { submitted_at: string | Date }>(r: T) => ({ ...r, submitted_at: new Date(r.submitted_at).toISOString() });

export function createBillingManualService(deps: { tx: Pick<TxRunner, "inShopTx" | "inUserTx">; instructions: string | null }): BillingManualService {
  const { tx, instructions } = deps;
  const admin = async <T>(userId: string, run: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await tx.inUserTx(userId, run);
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  return {
    state: (userId, shopId) =>
      tx.inShopTx(userId, shopId, async (q) => {
        const plans = await q.query<{ plan_code: string; name: string }>("select code as plan_code, name from public.plans where active and code <> 'trial' order by code");
        const claims = await q.query<Claim>("select id, plan_code, pack_code, method, reference, amount_pkr, status, note, submitted_at from public.subscription_payment_claims where shop_id = $1 order by submitted_at desc limit 12", [shopId]);
        const packs = await q.query<BillingManual["packs"][number]>("select code as pack_code, meter_key as meter, units, price_pkr from private.active_topup_packs()");
        // Phase 296: USD price turned into PKR, rounded up. No rate entered: no suggestion, the owner types the amount.
        const rate = await q.query<{ micro: string | number | null }>("select private.billing_pkr_per_usd_micro() as micro");
        const micro = Number(rate.rows[0]?.micro ?? 0);
        const priced = plans.rows.map((p) => {
          const usd = LAUNCH_PRICES.find((l) => l.code === p.plan_code)?.usd ?? null;
          return { ...p, price_usd: usd, price_pkr: usd !== null && micro > 0 ? Math.ceil((usd * micro) / 1_000_000) : null };
        });
        return { instructions, plans: instructions ? priced : [], packs: instructions ? packs.rows : [], claims: claims.rows.map(iso) };
      }),
    async submit(userId, shopId, body) {
      const c = billingClaimRequestSchema.safeParse(body);
      if (!c.success) throw new HttpError(422, "validation_error", "Validation failed");
      if (!instructions) throw new HttpError(503, "payments_unavailable", "Paying by hand is not offered");
      try {
        const sql = c.data.pack_code === undefined ? "select private.submit_payment_claim($1, $2, $3, $4, $5)" : "select private.submit_topup_claim($1, $2, $3, $4, $5)";
        await tx.inShopTx(userId, shopId, (q) => q.query(sql, [shopId, c.data.pack_code ?? c.data.plan_code, c.data.method, c.data.reference, c.data.amount_pkr]));
      } catch (err) {
        const dbCode = (err as { code?: string }).code;
        if (dbCode === "23505") throw new HttpError(409, "claim_exists", "A payment is already waiting, or this transaction id was used before");
        if (dbCode === "CD067") throw new HttpError(422, "validation_error", "This plan or pack cannot be paid this way now, or the amount is not the price");
        throw err;
      }
    },
    adminClaims: (userId) =>
      admin(userId, async (q) => ({ claims: (await q.query<AdminClaimList["claims"][number]>("select * from private.admin_list_payment_claims()")).rows.map(iso) })),
    adminPacks: (userId) =>
      admin(userId, async (q) => ({ packs: (await q.query<AdminPackList["packs"][number]>("select code, meter_key as meter, units, price_pkr, active from private.admin_list_topup_packs()")).rows })),
    async adminSavePack(userId, body) {
      const p = adminPackSaveRequestSchema.safeParse(body);
      if (!p.success) throw new HttpError(422, "validation_error", "Validation failed");
      await admin(userId, (q) => q.query("select private.admin_save_topup_pack($1, $2, $3, $4, $5, $6)", [p.data.code, p.data.meter, p.data.units, p.data.price_pkr, p.data.active, p.data.reason]));
    },
    async adminDecide(userId, body) {
      const d = adminClaimDecisionSchema.safeParse(body);
      if (!d.success) throw new HttpError(422, "validation_error", "Validation failed");
      await admin(userId, (q) => q.query("select private.admin_decide_payment_claim($1, $2, $3)", [d.data.claim_id, d.data.approve, d.data.note]));
    },
  };
}
