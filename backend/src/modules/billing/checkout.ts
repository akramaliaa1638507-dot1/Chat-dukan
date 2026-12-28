/** Phase 235: buying and managing a subscription, for any provider. Calls to the provider are never inside a transaction. */
import { adminPriceRequestSchema, billingCheckoutRequestSchema, type AdminPriceList, type BillingOffers } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "../platform-admin/service.js";
import type { BillingProvider, ManageLinks } from "./provider.js";

export interface BillingCheckoutService {
  offers(userId: string, shopId: string): Promise<BillingOffers>;
  checkout(userId: string, shopId: string, body: unknown): Promise<{ url: string }>;
  manage(userId: string, shopId: string): Promise<ManageLinks>;
  adminPrices(userId: string): Promise<AdminPriceList>;
  adminSetPrice(userId: string, body: unknown): Promise<void>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableBillingCheckoutService: BillingCheckoutService = { offers: down, checkout: down, manage: down, adminPrices: down, adminSetPrice: down };

type OfferRow = { plan_code: string; name: string; limits: BillingOffers["offers"][number]["limits"]; price_ref: string };
type SubRow = { provider: string | null; provider_subscription_ref: string | null; status: string };

const unavailable = () => new HttpError(503, "payments_unavailable", "Online payment is not set up");
const failed = () => new HttpError(502, "payment_provider_error", "The payment provider did not answer. Try again.");

export function createBillingCheckoutService(deps: { tx: Pick<TxRunner, "inShopTx" | "inUserTx">; provider: BillingProvider | null }): BillingCheckoutService {
  const { tx, provider } = deps;
  const read = async (q: Queryable, shopId: string, key: string) => ({
    offers: (await q.query<OfferRow>("select plan_code, name, limits, price_ref from private.billing_offers($1)", [key])).rows,
    sub: (await q.query<SubRow>("select provider, provider_subscription_ref, status from public.subscriptions where shop_id = $1", [shopId])).rows[0],
  });
  // A provider subscription that is not over: a second checkout would charge twice.
  const running = (s: SubRow | undefined) => !!s?.provider_subscription_ref && s.status !== "canceled" && s.status !== "expired";
  const admin = async <T>(userId: string, run: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await tx.inUserTx(userId, run);
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  return {
    async offers(userId, shopId) {
      if (!provider?.checkoutUrl) return { available: false, has_subscription: false, offers: [] };
      const { offers, sub } = await tx.inShopTx(userId, shopId, (q) => read(q, shopId, provider.key));
      return { available: true, has_subscription: running(sub), offers: offers.map(({ plan_code, name, limits }) => ({ plan_code, name, limits })) };
    },
    async checkout(userId, shopId, body) {
      const input = billingCheckoutRequestSchema.safeParse(body);
      if (!input.success) throw new HttpError(422, "validation_error", "Validation failed");
      if (!provider?.checkoutUrl) throw unavailable();
      const { offers, sub } = await tx.inShopTx(userId, shopId, (q) => read(q, shopId, provider.key));
      if (running(sub)) throw new HttpError(409, "subscription_exists", "This shop already has a subscription");
      const offer = offers.find((o) => o.plan_code === input.data.plan_code);
      if (!offer) throw new HttpError(404, "not_found", "This plan cannot be bought");
      try {
        return { url: await provider.checkoutUrl({ shopId, priceRef: offer.price_ref }) };
      } catch {
        throw failed();
      }
    },
    async manage(userId, shopId) {
      if (!provider?.manageLinks) throw unavailable();
      const { sub } = await tx.inShopTx(userId, shopId, (q) => read(q, shopId, provider.key));
      if (!sub?.provider_subscription_ref || sub.provider !== provider.key) throw new HttpError(404, "not_found", "No online subscription");
      try {
        return await provider.manageLinks(sub.provider_subscription_ref);
      } catch {
        throw failed();
      }
    },
    adminPrices: (userId) => admin(userId, async (q) => ({ prices: (await q.query<AdminPriceList["prices"][number]>("select provider, price_ref, plan_code from private.admin_list_prices()")).rows })),
    async adminSetPrice(userId, body) {
      const p = adminPriceRequestSchema.safeParse(body);
      if (!p.success) throw new HttpError(422, "validation_error", "Validation failed");
      await admin(userId, (q) => q.query("select private.admin_set_price($1, $2, $3, $4)", [p.data.provider, p.data.plan_code, p.data.price_ref, p.data.reason]));
    },
  };
}
