import { createHash, randomBytes } from "node:crypto";
import type { CashflowApiKey, CreateApiExpenseRequest, CreateApiKeyRequest } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";

/** Phase 282: keys of the public CashFlow API and what a key may do. The key is shown once; only its hash is kept. */
export interface CashflowApiService {
  keys(userId: string, shopId: string): Promise<CashflowApiKey[]>;
  createKey(userId: string, shopId: string, body: CreateApiKeyRequest): Promise<{ key: CashflowApiKey; secret: string }>;
  revokeKey(userId: string, shopId: string, keyId: string): Promise<void>;
  balances(secret: string): Promise<{ currency: string; account: string; balance_minor: number }[]>;
  transactions(secret: string, before: string | null): Promise<{ id: string; kind: string; currency: string; amount_minor: number; occurred_at: string; posted_at: string }[]>;
  addExpense(secret: string, idempotencyKey: string, body: CreateApiExpenseRequest): Promise<{ id: string }>;
}

const off = (): Promise<never> => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableCashflowApiService: CashflowApiService = { keys: off, createKey: off, revokeKey: off, balances: off, transactions: off, addExpense: off };

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const hashOf = (secret: string): string => createHash("sha256").update(secret).digest("hex");
const keyOf = (r: Row): CashflowApiKey => ({
  id: String(r["id"]), name: String(r["name"]), can_write: r["can_write"] === true,
  created_at: iso(r["created_at"]), revoked_at: r["revoked_at"] === null ? null : iso(r["revoked_at"]),
});
const COLUMNS = "id, name, can_write, created_at, revoked_at";

export function createCashflowApiService(deps: { tx: TxRunner }): CashflowApiService {
  /** A request with a key has no person and no shop of its own: the database functions find the shop from the hash. */
  const withKey = async <T>(fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await deps.tx.inJobTx(null, fn);
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (code === "CD183") throw new HttpError(401, "unauthorized", "Unknown or revoked key");
      if (code === "CD184") throw new HttpError(403, "forbidden", "This key may not do that");
      if (code === "CD182") throw new HttpError(409, "version_conflict", "The idempotency key was used before");
      if (code === "23503") throw new HttpError(422, "validation_error", "Unknown account");
      throw e;
    }
  };
  return {
    keys: (userId, shopId) =>
      deps.tx.inShopTx(userId, shopId, async (q) => ((await q.query(`select ${COLUMNS} from public.cf_api_keys where shop_id = $1 order by created_at desc limit 50`, [shopId])).rows as Row[]).map(keyOf)),
    createKey: (userId, shopId, body) =>
      deps.tx.inShopTx(userId, shopId, async (q) => {
        const has = await q.query("select private.shop_has_product($1, 'cashflow') as ok", [shopId]);
        if ((has.rows[0] as Row | undefined)?.["ok"] !== true) throw new HttpError(403, "forbidden", "The plan of this shop does not include CashFlow");
        const secret = `cfk_${randomBytes(32).toString("base64url")}`;
        const res = await q.query(`insert into public.cf_api_keys (shop_id, name, key_hash, can_write) values ($1, $2, $3, $4) returning ${COLUMNS}`, [shopId, body.name, hashOf(secret), body.can_write]);
        return { key: keyOf(res.rows[0] as Row), secret };
      }),
    revokeKey: (userId, shopId, keyId) =>
      deps.tx.inShopTx(userId, shopId, async (q) => {
        const res = await q.query("update public.cf_api_keys set revoked_at = now() where shop_id = $1 and id = $2 and revoked_at is null returning id", [shopId, keyId]);
        if (!res.rows[0]) throw new HttpError(404, "not_found", "Key not found");
      }),
    balances: (secret) =>
      withKey(async (q) => ((await q.query("select * from private.cf_api_balances($1)", [hashOf(secret)])).rows as Row[]).map((r) => ({ currency: String(r["currency"]), account: String(r["account"]), balance_minor: Number(r["balance_minor"]) }))),
    transactions: (secret, before) =>
      withKey(async (q) =>
        ((await q.query("select * from private.cf_api_transactions($1, $2)", [hashOf(secret), before])).rows as Row[]).map((r) => ({
          id: String(r["id"]), kind: String(r["kind"]), currency: String(r["currency"]), amount_minor: Number(r["amount_minor"]), occurred_at: iso(r["occurred_at"]), posted_at: iso(r["posted_at"]),
        })),
      ),
    addExpense: (secret, idempotencyKey, body) =>
      withKey(async (q) => {
        const res = await q.query("select private.cf_api_add_expense($1, $2, $3, $4, $5) as id", [hashOf(secret), body.category, body.amount_minor, body.account_id ?? null, idempotencyKey]);
        return { id: String((res.rows[0] as Row)["id"]) };
      }),
  };
}
