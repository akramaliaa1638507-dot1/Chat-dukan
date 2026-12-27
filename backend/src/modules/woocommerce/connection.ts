import { randomBytes } from "node:crypto";
import type { WooCommerceConnectRequest, WooCommerceConnectionState, WooCommerceOrders } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Outbox } from "../../jobs/outbox.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { WooCommerceError } from "./client.js";
import type { WooCommerceClient } from "./client.js";
import { wooImportEvent, wooRegisterEvent } from "./events.js";
import { normalizeStoreUrl } from "./rules.js";

export interface WooCommerceConnectionService {
  state(userId: string, shop: { id: string }): Promise<WooCommerceConnectionState>;
  orders(userId: string, shop: { id: string }): Promise<WooCommerceOrders>;
  connect(userId: string, shop: { id: string }, input: WooCommerceConnectRequest, requestId?: string): Promise<WooCommerceConnectionState>;
  disconnect(userId: string, shop: { id: string }, requestId?: string): Promise<WooCommerceConnectionState>;
}

export const unavailableWooCommerceConnectionService = new Proxy({} as WooCommerceConnectionService, {
  get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

const taken = () => new HttpError(409, "woocommerce_store_taken", "This store or this shop already has a store connection");

async function listAccounts(q: Queryable, shopId: string) {
  const { rows } = await q.query<{ id: string; status: WooCommerceConnectionState["accounts"][number]["status"]; external_account_id: string | null; last_error: string | null; last_sync_at: Date | string | null }>(
    "select id, status, external_account_id, last_error, last_sync_at from public.integration_accounts where shop_id = $1 and provider_key = 'woocommerce' and status <> 'revoked' order by created_at, id",
    [shopId],
  );
  return rows;
}

/** Phase 198: the last 20 orders meant for this shop's WooCommerce store. No customer data. */
async function listOrders(q: Queryable, shopId: string): Promise<WooCommerceOrders["orders"]> {
  const { rows } = await q.query<Omit<WooCommerceOrders["orders"][number], "order_number"> & { order_number: string }>(
    `select e.order_id, o.order_number, e.status, e.error_code
       from public.shopify_order_exports e join public.orders o on o.shop_id = e.shop_id and o.id = e.order_id
       join public.integration_accounts a on a.id = e.integration_account_id and a.provider_key = 'woocommerce'
      where e.shop_id = $1 order by e.created_at desc, e.order_id limit 20`,
    [shopId],
  );
  return rows.map((r) => ({ ...r, order_number: Number(r.order_number) }));
}

/** Phase 194. The route checks integrations.manage. The keys are tried outside any transaction, then stored encrypted. */
export function createWooCommerceConnectionService(deps: { tx: TxRunner; client: WooCommerceClient; credentials: CredentialStore | null; outbox: Pick<Outbox, "enqueue"> }): WooCommerceConnectionService {
  const { tx, client, credentials } = deps;

  const state = async (userId: string, shopId: string): Promise<WooCommerceConnectionState> => {
    const rows = await tx.inShopTx(userId, shopId, (q) => listAccounts(q, shopId));
    return { configured: credentials !== null, accounts: rows.map((r) => ({ id: r.id, status: r.status, store_url: r.external_account_id, last_error: r.last_error, last_sync_at: r.last_sync_at === null ? null : new Date(r.last_sync_at).toISOString() })) };
  };

  return {
    state: (userId, shop) => state(userId, shop.id),

    orders: async (userId, shop) => ({ orders: await tx.inShopTx(userId, shop.id, (q) => listOrders(q, shop.id)) }),

    async connect(userId, shop, input, requestId) {
      if (!credentials) throw new HttpError(503, "woocommerce_not_configured", "Store connection is not set up on this server");
      const storeUrl = normalizeStoreUrl(input.store_url);
      if (!storeUrl) throw new HttpError(422, "woocommerce_url_invalid", "Enter the https address of your store");
      const keys = { consumerKey: input.consumer_key, consumerSecret: input.consumer_secret };

      let currency: string;
      try {
        ({ currency } = await client.verify(storeUrl, keys));
      } catch (err) {
        if (!(err instanceof WooCommerceError)) throw err;
        throw err.kind === "rejected"
          ? new HttpError(422, "woocommerce_rejected", "The store did not accept these keys")
          : new HttpError(502, "woocommerce_unavailable", "The store could not be reached");
      }
      const shopCurrency = await tx.inShopTx(userId, shop.id, async (q) => {
        const { rows } = await q.query<{ c: string }>("select default_currency as c from public.shops where id = $1", [shop.id]);
        return rows[0]?.c.trim();
      });
      if (currency !== shopCurrency) throw new HttpError(422, "woocommerce_currency_mismatch", "The store currency is different from the shop currency");

      const actor = { type: "user", id: userId } as const;
      const accountId = await tx.inShopTx(userId, shop.id, async (q) => {
        const { rows } = await q.query<{ id: string }>(
          `insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
           values ($1, 'commerce', 'woocommerce', 'pending', $2)
           on conflict (shop_id, provider_key, external_account_id) do update
             set status = case when public.integration_accounts.status in ('connected', 'error') then public.integration_accounts.status else 'pending' end
           returning id`,
          [shop.id, storeUrl],
        );
        const id = rows[0]?.id;
        if (!id) throw new Error("integration account was not written");
        return id;
      });
      await credentials.put(shop.id, accountId, JSON.stringify({ consumer_key: keys.consumerKey, consumer_secret: keys.consumerSecret, webhook_secret: randomBytes(32).toString("hex") }), actor, requestId);
      try {
        await tx.inShopTx(userId, shop.id, async (q) => {
          await q.query("update public.integration_accounts set status = 'connected', last_error = null where shop_id = $1 and id = $2 and provider_key = 'woocommerce'", [shop.id, accountId]);
          // The first read starts with the connection, in the same transaction.
          await deps.outbox.enqueue(q, wooImportEvent(shop.id, accountId, String(Date.now()), 1));
          await deps.outbox.enqueue(q, wooRegisterEvent(shop.id, accountId, String(Date.now())));
          await writeAudit(q, { shopId: shop.id, actor, action: "woocommerce.connect", entityType: "integration_account", entityId: accountId, after: { provider: "woocommerce", status: "connected" }, ...(requestId ? { requestId } : {}) });
        });
      } catch (err) {
        if ((err as { code?: unknown } | null)?.code !== "23505") throw err;
        await credentials.revoke(shop.id, accountId, actor, requestId);
        throw taken();
      }
      return state(userId, shop.id);
    },

    async disconnect(userId, shop, requestId) {
      const actor = { type: "user", id: userId } as const;
      for (const a of await tx.inShopTx(userId, shop.id, (q) => listAccounts(q, shop.id))) {
        if (credentials) await credentials.revoke(shop.id, a.id, actor, requestId);
        await tx.inShopTx(userId, shop.id, async (q) => {
          await q.query("update public.integration_accounts set status = 'revoked', last_error = null where shop_id = $1 and id = $2 and provider_key = 'woocommerce'", [shop.id, a.id]);
          await writeAudit(q, { shopId: shop.id, actor, action: "woocommerce.disconnect", entityType: "integration_account", entityId: a.id, after: { provider: "woocommerce", status: "revoked" }, ...(requestId ? { requestId } : {}) });
        });
      }
      return state(userId, shop.id);
    },
  };
}
