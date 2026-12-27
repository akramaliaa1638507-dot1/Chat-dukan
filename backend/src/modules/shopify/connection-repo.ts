import type { ShopifyConnectionState, ShopifyOrderRow } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

export interface ShopifyAccountRow {
  id: string;
  status: ShopifyConnectionState["accounts"][number]["status"];
  external_account_id: string | null;
  last_error: string | null;
  last_sync_at: Date | null;
}

/** The store already belongs to another shop, or this shop already has a live store (the two indexes of migration 71). */
export class ShopifyConflictError extends Error {
  override readonly name = "ShopifyConflictError";
}

export interface ShopifyConnectionRepo {
  /** The newest 20 order exports of the shop. */
  listOrders(q: Queryable, shopId: string): Promise<ShopifyOrderRow[]>;
  list(q: Queryable, shopId: string): Promise<ShopifyAccountRow[]>;
  /** A new pending row, or the same store of the same shop again. A live row keeps its status. Returns the id. */
  upsert(q: Queryable, shopId: string, shopDomain: string): Promise<string>;
  connect(q: Queryable, shopId: string, accountId: string, scopes: readonly string[], connectedAt: Date): Promise<void>;
  revoke(q: Queryable, shopId: string, accountId: string): Promise<void>;
}

export const pgShopifyConnectionRepo: ShopifyConnectionRepo = {
  async listOrders(q, shopId) {
    const { rows } = await q.query<Omit<ShopifyOrderRow, "order_number"> & { order_number: string }>(
      `select e.order_id, o.order_number, e.status, e.error_code
         from public.shopify_order_exports e join public.orders o on o.shop_id = e.shop_id and o.id = e.order_id
         join public.integration_accounts a on a.id = e.integration_account_id and a.provider_key = 'shopify'
        where e.shop_id = $1 order by e.created_at desc, e.order_id limit 20`,
      [shopId],
    );
    return rows.map((r) => ({ ...r, order_number: Number(r.order_number) }));
  },
  async list(q, shopId) {
    const { rows } = await q.query<ShopifyAccountRow>(
      "select id, status, external_account_id, last_error, last_sync_at from public.integration_accounts where shop_id = $1 and provider_key = 'shopify' and status <> 'revoked' order by created_at, id",
      [shopId],
    );
    return rows;
  },
  async upsert(q, shopId, shopDomain) {
    const { rows } = await q.query<{ id: string }>(
      `insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
       values ($1, 'commerce', 'shopify', 'pending', $2)
       on conflict (shop_id, provider_key, external_account_id) do update
         set status = case when public.integration_accounts.status in ('connected', 'error') then public.integration_accounts.status else 'pending' end
       returning id`,
      [shopId, shopDomain],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("integration account was not written");
    return id;
  },
  async connect(q, shopId, accountId, scopes, connectedAt) {
    try {
      await q.query(
        "update public.integration_accounts set status = 'connected', last_error = null, capabilities = $3::jsonb where shop_id = $1 and id = $2 and provider_key = 'shopify'",
        [shopId, accountId, JSON.stringify({ scopes, connected_at: connectedAt.toISOString() })],
      );
    } catch (err) {
      if (typeof err === "object" && err !== null && (err as { code?: unknown }).code === "23505") throw new ShopifyConflictError();
      throw err;
    }
  },
  async revoke(q, shopId, accountId) {
    await q.query("update public.integration_accounts set status = 'revoked', last_error = null where shop_id = $1 and id = $2 and provider_key = 'shopify'", [shopId, accountId]);
  },
};
