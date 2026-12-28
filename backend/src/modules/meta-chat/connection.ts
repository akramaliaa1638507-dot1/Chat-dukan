import type { ConnectMetaRequest, DisconnectMetaRequest, MetaConnectionState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import type { MetaChannel } from "./rules.js";

export interface MetaConnectionService {
  state(userId: string, shopId: string): Promise<MetaConnectionState>;
  connect(userId: string, shopId: string, body: ConnectMetaRequest, requestId?: string): Promise<MetaConnectionState>;
  disconnect(userId: string, shopId: string, body: DisconnectMetaRequest, requestId?: string): Promise<MetaConnectionState>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableMetaConnectionService: MetaConnectionService = { state: down, connect: down, disconnect: down };

type Row = { id: string; channel: MetaChannel; status: MetaConnectionState["accounts"][number]["status"]; name: string | null };

/**
 * Connect by pasting a Page access token (phase 223, docs/22). Meta itself says which Page or Instagram account the
 * token belongs to, so a shop cannot name somebody else's. The token is stored encrypted and never returned or logged.
 */
export function createMetaConnectionService(deps: { tx: TxRunner; credentials: CredentialStore | null; version: string | null; fetchFn?: typeof fetch }): MetaConnectionService {
  const { tx, credentials, version } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const list = (userId: string, shopId: string) =>
    tx.inShopTx(userId, shopId, async (q) =>
      (await q.query<Row>(
        "select id, provider_key as channel, status, capabilities->>'name' as name from public.integration_accounts where shop_id = $1 and provider_key in ('messenger', 'instagram') and status <> 'revoked' order by created_at, id",
        [shopId],
      )).rows,
    );
  const state = async (userId: string, shopId: string): Promise<MetaConnectionState> => ({
    configured: credentials !== null && version !== null,
    accounts: (await list(userId, shopId)).map((r) => ({ channel: r.channel, status: r.status, name: r.name })),
  });
  const graph = async (path: string, token: string, method: "GET" | "POST"): Promise<Record<string, unknown>> => {
    let res: Response;
    try {
      res = await fetchFn(`https://graph.facebook.com/${version}/${path}`, { method, headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new HttpError(502, "meta_unavailable", "Meta could not be reached");
    }
    if (res.status >= 500) throw new HttpError(502, "meta_unavailable", "Meta could not be reached");
    if (!res.ok) throw new HttpError(422, "meta_token_rejected", "Meta did not accept this Page access token");
    return (await res.json()) as Record<string, unknown>;
  };
  const revoke = async (userId: string, shopId: string, id: string, requestId?: string): Promise<void> => {
    if (credentials) await credentials.revoke(shopId, id, { type: "user", id: userId }, requestId);
    await tx.inShopTx(userId, shopId, async (q) => {
      await q.query("update public.integration_accounts set status = 'revoked', updated_at = now() where shop_id = $1 and id = $2", [shopId, id]);
      await writeAudit(q, { shopId, actor: { type: "user", id: userId }, action: "meta.disconnect", entityType: "integration_account", entityId: id, after: { status: "revoked" }, ...(requestId ? { requestId } : {}) });
    });
  };

  return {
    state,
    async connect(userId, shopId, body, requestId) {
      if (!credentials || !version) throw new HttpError(503, "meta_not_configured", "Messenger and Instagram are not set up on this server");
      const token = body.page_access_token;
      const me = await graph("me?fields=id,name,instagram_business_account{id,username}", token, "GET");
      const ig = me["instagram_business_account"] as { id?: unknown; username?: unknown } | undefined;
      const externalId = body.channel === "messenger" ? me["id"] : ig?.id;
      const name = body.channel === "messenger" ? me["name"] : ig?.username;
      if (typeof externalId !== "string") throw new HttpError(422, "meta_account_missing", "This token has no account for that channel");
      const others = (await list(userId, shopId)).filter((a) => a.channel === body.channel);
      await graph("me/subscribed_apps?subscribed_fields=messages", token, "POST");

      let id: string;
      try {
        id = await tx.inShopTx(userId, shopId, async (q) => {
          const { rows } = await q.query<{ id: string }>(
            `insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id, capabilities)
             values ($1, 'channel', $2, 'pending', $3, $4::jsonb)
             on conflict (shop_id, provider_key, external_account_id) do update set status = 'pending', capabilities = excluded.capabilities, last_error = null, updated_at = now()
             returning id`,
            [shopId, body.channel, externalId, JSON.stringify({ name: typeof name === "string" ? name : null })],
          );
          const row = rows[0]?.id;
          if (!row) throw new Error("integration account was not written");
          return row;
        });
      } catch (err) {
        if ((err as { code?: unknown } | null)?.code === "23505") throw new HttpError(409, "meta_account_taken", "This account is already connected to another shop");
        throw err;
      }
      await credentials.put(shopId, id, token, { type: "user", id: userId }, requestId);
      await tx.inShopTx(userId, shopId, async (q) => {
        await q.query("update public.integration_accounts set status = 'connected', updated_at = now() where shop_id = $1 and id = $2", [shopId, id]);
        await writeAudit(q, { shopId, actor: { type: "user", id: userId }, action: "meta.connect", entityType: "integration_account", entityId: id, after: { provider: body.channel, status: "connected" }, ...(requestId ? { requestId } : {}) });
      });
      // One account per channel: the earlier one goes only after the new one works.
      for (const old of others) if (old.id !== id) await revoke(userId, shopId, old.id, requestId);
      return state(userId, shopId);
    },
    async disconnect(userId, shopId, body, requestId) {
      for (const a of (await list(userId, shopId)).filter((r) => r.channel === body.channel)) await revoke(userId, shopId, a.id, requestId);
      return state(userId, shopId);
    },
  };
}
