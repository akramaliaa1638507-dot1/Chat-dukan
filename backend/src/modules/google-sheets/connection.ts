import type { GoogleSheetsCompleteRequest, GoogleSheetsConnectionState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { HttpError } from "../../problem.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { GoogleError } from "./client.js";
import type { GoogleClient, GoogleGrant } from "./client.js";
import { sheetsSyncEvent } from "./events.js";
import { GOOGLE_SHEETS_SCOPE, googleAuthorizeUrl, signGoogleState, verifyGoogleState } from "./oauth.js";

export const GOOGLE_SHEETS_PROVIDER_KEY = "google_sheets";
/** One Google connection per shop. We do not ask Google who the person is, so there is no account id to keep. */
const EXTERNAL_ID = "google";

export interface GoogleSheetsConnectionService {
  state(userId: string, shop: { id: string }): Promise<GoogleSheetsConnectionState>;
  start(userId: string, shop: { id: string }): Promise<{ authorize_url: string }>;
  complete(userId: string, shop: { id: string }, input: GoogleSheetsCompleteRequest, requestId?: string): Promise<GoogleSheetsConnectionState>;
  disconnect(userId: string, shop: { id: string }, requestId?: string): Promise<GoogleSheetsConnectionState>;
}

export const unavailableGoogleSheetsConnectionService = new Proxy({} as GoogleSheetsConnectionService, {
  get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

async function listAccounts(q: Queryable, shopId: string) {
  const { rows } = await q.query<{ id: string; status: GoogleSheetsConnectionState["accounts"][number]["status"]; last_error: string | null; last_sync_at: Date | string | null; sheet: string | null }>(
    "select id, status, last_error, last_sync_at, capabilities->>'spreadsheet_id' as sheet from public.integration_accounts where shop_id = $1 and provider_key = 'google_sheets' and status <> 'revoked' order by created_at, id",
    [shopId],
  );
  return rows;
}

/** Phase 200. The route checks integrations.manage. `start` writes nothing; Google is called outside any transaction. */
export function createGoogleSheetsConnectionService(deps: {
  tx: TxRunner;
  client: GoogleClient;
  credentials: CredentialStore | null;
  app: { clientId: string; clientSecret: string } | null;
  outbox: Pick<Outbox, "enqueue">;
  /** Google sends the person back to `<it>/google-sheets/callback` (screen: phase 202). */
  webOrigin: string;
  now?: () => number;
}): GoogleSheetsConnectionService {
  const { tx, client, credentials, app } = deps;
  const now = deps.now ?? Date.now;
  const redirectUri = `${deps.webOrigin.replace(/\/+$/, "")}/google-sheets/callback`;

  const setup = () => {
    if (!app || !credentials) throw new HttpError(503, "google_sheets_not_configured", "Google Sheets is not set up on this server");
    return { app, credentials };
  };

  const state = async (userId: string, shopId: string): Promise<GoogleSheetsConnectionState> => {
    const rows = await tx.inShopTx(userId, shopId, (q) => listAccounts(q, shopId));
    return {
      configured: app !== null && credentials !== null,
      accounts: rows.map((r) => ({ id: r.id, status: r.status, last_error: r.last_error, last_sync_at: r.last_sync_at === null ? null : new Date(r.last_sync_at).toISOString(), sheet_url: r.sheet ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(r.sheet)}` : null })),
    };
  };

  return {
    state: (userId, shop) => state(userId, shop.id),

    async start(userId, shop) {
      const { app } = setup();
      const token = signGoogleState({ userId, shopId: shop.id }, app.clientSecret, now());
      return { authorize_url: googleAuthorizeUrl({ clientId: app.clientId, redirectUri, state: token }) };
    },

    async complete(userId, shop, input, requestId) {
      const { app, credentials } = setup();
      if (!verifyGoogleState(input.state, { userId, shopId: shop.id }, app.clientSecret, now())) {
        throw new HttpError(422, "google_sheets_request_invalid", "Start the connection again");
      }
      let grant: GoogleGrant;
      try {
        grant = await client.exchangeCode({ clientId: app.clientId, clientSecret: app.clientSecret, redirectUri, code: input.code });
      } catch (err) {
        if (!(err instanceof GoogleError)) throw err;
        throw err.kind === "rejected"
          ? new HttpError(422, "google_sheets_rejected", "Google did not accept the request")
          : new HttpError(502, "google_sheets_unavailable", "Google could not be reached");
      }
      // Google lets the person untick a permission, so look at what was really granted.
      if (!grant.scopes.includes(GOOGLE_SHEETS_SCOPE) || !grant.refreshToken) {
        throw new HttpError(422, "google_sheets_scope_missing", "Google did not give the needed permission");
      }

      const actor = { type: "user", id: userId } as const;
      const accountId = await tx.inShopTx(userId, shop.id, async (q) => {
        const { rows } = await q.query<{ id: string }>(
          `insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
           values ($1, 'sheet', 'google_sheets', 'pending', $2)
           on conflict (shop_id, provider_key, external_account_id) do update
             set status = case when public.integration_accounts.status in ('connected', 'error') then public.integration_accounts.status else 'pending' end
           returning id`,
          [shop.id, EXTERNAL_ID],
        );
        const id = rows[0]?.id;
        if (!id) throw new Error("integration account was not written");
        return id;
      });
      await credentials.put(shop.id, accountId, JSON.stringify({ refresh_token: grant.refreshToken }), actor, requestId);
      await tx.inShopTx(userId, shop.id, async (q) => {
        await q.query("update public.integration_accounts set status = 'connected', last_error = null where shop_id = $1 and id = $2 and provider_key = 'google_sheets'", [shop.id, accountId]);
        // The first write starts with the connection, in the same transaction.
        await deps.outbox.enqueue(q, sheetsSyncEvent(shop.id, accountId, String(now())));
        await writeAudit(q, { shopId: shop.id, actor, action: "google_sheets.connect", entityType: "integration_account", entityId: accountId, after: { provider: GOOGLE_SHEETS_PROVIDER_KEY, status: "connected" }, ...(requestId ? { requestId } : {}) });
      });
      return state(userId, shop.id);
    },

    async disconnect(userId, shop, requestId) {
      const actor = { type: "user", id: userId } as const;
      for (const a of await tx.inShopTx(userId, shop.id, (q) => listAccounts(q, shop.id))) {
        if (credentials) {
          const token = parseRefreshToken(await credentials.get(shop.id, a.id, actor));
          // Best effort: our copy is removed even if Google cannot be reached.
          if (token) await client.revoke(token).catch((err: unknown) => {
            if (!(err instanceof GoogleError)) throw err;
          });
          await credentials.revoke(shop.id, a.id, actor, requestId);
        }
        await tx.inShopTx(userId, shop.id, async (q) => {
          await q.query("update public.integration_accounts set status = 'revoked', last_error = null where shop_id = $1 and id = $2 and provider_key = 'google_sheets'", [shop.id, a.id]);
          await writeAudit(q, { shopId: shop.id, actor, action: "google_sheets.disconnect", entityType: "integration_account", entityId: a.id, after: { provider: GOOGLE_SHEETS_PROVIDER_KEY, status: "revoked" }, ...(requestId ? { requestId } : {}) });
        });
      }
      return state(userId, shop.id);
    },
  };
}

export function parseRefreshToken(raw: string | null): string | null {
  try {
    const value = (JSON.parse(raw ?? "null") as { refresh_token?: unknown } | null)?.refresh_token;
    return typeof value === "string" && value ? value : null;
  } catch {
    return null;
  }
}
