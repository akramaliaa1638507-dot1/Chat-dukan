import type { ShopifyConnectionState, ShopifyOrders } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Outbox } from "../../jobs/outbox.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import type { WebhookInboxRepo } from "../../webhooks/repo.js";
import { ShopifyError } from "./client.js";
import type { ShopifyClient, ShopifyTokens } from "./client.js";
import { ShopifyConflictError } from "./connection-repo.js";
import type { ShopifyConnectionRepo } from "./connection-repo.js";
import { serializeShopifyTokens } from "./credentials.js";
import { importEvent } from "./events.js";
import { SHOPIFY_SCOPES, authorizeUrl, signState, verifySignedQuery, verifyState } from "./oauth.js";
import { SHOPIFY_PROVIDER_KEY } from "./provider.js";

export interface ShopifyConnectionService {
  orders(userId: string, shop: { id: string }): Promise<ShopifyOrders>;
  state(userId: string, shop: { id: string }): Promise<ShopifyConnectionState>;
  start(userId: string, shop: { id: string }, query: string): Promise<{ authorize_url: string }>;
  complete(userId: string, shop: { id: string }, query: string, requestId?: string): Promise<ShopifyConnectionState>;
  disconnect(userId: string, shop: { id: string }, requestId?: string): Promise<ShopifyConnectionState>;
}

export const unavailableShopifyConnectionService = new Proxy({} as ShopifyConnectionService, {
  get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

const badQuery = () => new HttpError(422, "shopify_request_invalid", "Open ChatDukan from your Shopify admin and try again");
const taken = () => new HttpError(409, "shopify_store_taken", "This store or this shop already has another Shopify connection");

/**
 * Connecting a shop's Shopify store (phase 185, docs/17). The route checks integrations.manage.
 * `start` writes nothing. `complete` checks the signature and the state, refuses a store of another shop BEFORE the code is used
 * (a new token would retire that shop's token), exchanges the code outside any transaction, then stores and connects.
 */
export function createShopifyConnectionService(deps: {
  tx: TxRunner;
  repo: ShopifyConnectionRepo;
  accounts: Pick<WebhookInboxRepo, "resolveAccount">;
  client: ShopifyClient;
  credentials: CredentialStore | null;
  app: { clientId: string; clientSecret: string } | null;
  outbox: Pick<Outbox, "enqueue">;
  /** The web address (config WEB_ORIGIN). Shopify sends the merchant back to `<it>/shopify/callback` (screen: phase 187). */
  webOrigin: string;
  now?: () => number;
}): ShopifyConnectionService {
  const { tx, repo, client, credentials, app } = deps;
  const now = deps.now ?? Date.now;
  const redirectUri = `${deps.webOrigin.replace(/\/+$/, "")}/shopify/callback`;

  const setup = () => {
    if (!app || !credentials) throw new HttpError(503, "shopify_not_configured", "Shopify connection is not set up on this server");
    return { app, credentials };
  };

  const state = async (userId: string, shopId: string): Promise<ShopifyConnectionState> => {
    const rows = await tx.inShopTx(userId, shopId, (q) => repo.list(q, shopId));
    return {
      configured: app !== null && credentials !== null,
      accounts: rows.map((r) => ({ id: r.id, status: r.status, shop_domain: r.external_account_id, last_error: r.last_error, last_sync_at: r.last_sync_at?.toISOString() ?? null })),
    };
  };

  /** Refuses when the store is live elsewhere, or this shop has another live store. */
  const assertFree = async (userId: string, shopId: string, domain: string): Promise<void> => {
    const owners = await tx.inJobTx(null, (q) => deps.accounts.resolveAccount(q, SHOPIFY_PROVIDER_KEY, domain));
    if (owners.some((o) => o.shop_id !== shopId)) throw taken();
    const mine = await tx.inShopTx(userId, shopId, (q) => repo.list(q, shopId));
    if (mine.some((a) => (a.status === "connected" || a.status === "error") && a.external_account_id !== domain)) throw taken();
  };

  return {
    state: (userId, shop) => state(userId, shop.id),
    orders: async (userId, shop) => ({ orders: await tx.inShopTx(userId, shop.id, (q) => repo.listOrders(q, shop.id)) }),

    async start(userId, shop, query) {
      const { app } = setup();
      const signed = verifySignedQuery(query, app.clientSecret, now());
      if (!signed) throw badQuery();
      await assertFree(userId, shop.id, signed.shopDomain);
      const stateToken = signState({ userId, shopId: shop.id, shopDomain: signed.shopDomain }, app.clientSecret, now());
      return { authorize_url: authorizeUrl({ shopDomain: signed.shopDomain, clientId: app.clientId, redirectUri, state: stateToken }) };
    },

    async complete(userId, shop, query, requestId) {
      const { app, credentials } = setup();
      const signed = verifySignedQuery(query, app.clientSecret, now());
      const code = signed?.params.get("code");
      if (!signed || !code || code.length > 512) throw badQuery();
      const claims = { userId, shopId: shop.id, shopDomain: signed.shopDomain };
      if (!verifyState(signed.params.get("state") ?? "", claims, app.clientSecret, now())) throw badQuery();
      await assertFree(userId, shop.id, signed.shopDomain);

      let tokens: ShopifyTokens;
      try {
        tokens = await client.exchangeCode({ shopDomain: signed.shopDomain, clientId: app.clientId, clientSecret: app.clientSecret, code });
      } catch (err) {
        if (!(err instanceof ShopifyError)) throw err;
        throw err.kind === "rejected"
          ? new HttpError(422, "shopify_rejected", "Shopify did not accept the request")
          : new HttpError(502, "shopify_unavailable", "Shopify could not be reached");
      }
      // A write scope includes the read scope.
      const granted = new Set(tokens.scopes);
      if (SHOPIFY_SCOPES.some((s) => !granted.has(s) && !granted.has(s.replace("read_", "write_")))) {
        throw new HttpError(422, "shopify_scopes_missing", "Shopify did not grant the needed permissions");
      }

      const actor = { type: "user", id: userId } as const;
      const accountId = await tx.inShopTx(userId, shop.id, (q) => repo.upsert(q, shop.id, signed.shopDomain));
      await credentials.put(shop.id, accountId, serializeShopifyTokens(tokens), actor, requestId);
      try {
        await tx.inShopTx(userId, shop.id, async (q) => {
          await repo.connect(q, shop.id, accountId, tokens.scopes, new Date(now()));
          // The first import starts with the connection, in the same transaction.
          await deps.outbox.enqueue(q, importEvent(shop.id, accountId, String(now()), "0"));
          await writeAudit(q, { shopId: shop.id, actor, action: "shopify.connect", entityType: "integration_account", entityId: accountId, after: { provider: "shopify", status: "connected" }, ...(requestId ? { requestId } : {}) });
        });
      } catch (err) {
        if (!(err instanceof ShopifyConflictError)) throw err;
        await credentials.revoke(shop.id, accountId, actor, requestId);
        throw taken();
      }
      return state(userId, shop.id);
    },

    async disconnect(userId, shop, requestId) {
      const actor = { type: "user", id: userId } as const;
      const rows = await tx.inShopTx(userId, shop.id, (q) => repo.list(q, shop.id));
      for (const a of rows) {
        if (credentials) await credentials.revoke(shop.id, a.id, actor, requestId);
        await tx.inShopTx(userId, shop.id, async (q) => {
          await repo.revoke(q, shop.id, a.id);
          await writeAudit(q, { shopId: shop.id, actor, action: "shopify.disconnect", entityType: "integration_account", entityId: a.id, after: { provider: "shopify", status: "revoked" }, ...(requestId ? { requestId } : {}) });
        });
      }
      return state(userId, shop.id);
    },
  };
}
