import pg from "pg";
import type { QueryResultRow } from "pg";

/** The only thing repository code sees. A fake with this shape is enough for most unit tests. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

/**
 * Runs code inside ONE database transaction with the request context set (docs/02 section 1, rule 3):
 *  - inUserTx: only app.user_id is set. For user-level data (profile, my shops).
 *  - inShopTx: app.user_id and app.shop_id are set. The caller must have resolved the shop from a
 *    real membership first. Tenant tables only match rows of this shop (docs/01 section 13).
 *  - inJobTx: for background work with no signed-in user. app.user_id stays empty, app.shop_id is set
 *    to the shop the job belongs to (or empty for the few narrow functions that read across shops).
 *  - inAgentTx: an AI agent run (phase 33A uses it). app.user_id is empty, app.shop_id is the agent's shop, or empty for
 *    a platform agent (which does not use this runner for tenant data at all).
 * Every transaction also says WHO is acting in app.actor_type: 'user' (inUserTx, inShopTx), 'system' (inJobTx) or
 * 'ai' (inAgentTx). The AI governance tables accept changes from 'user' only (migration 6), so an agent path can
 * never change its own grants, budgets or kill switches, even by mistake.
 * All settings are transaction local, so they cannot leak to the next request on a pooled connection.
 * Never call an external service inside the callback (brief 1).
 */
export interface TxRunner {
  inUserTx<T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T>;
  inShopTx<T>(userId: string, shopId: string, fn: (q: Queryable) => Promise<T>): Promise<T>;
  inJobTx<T>(shopId: string | null, fn: (q: Queryable) => Promise<T>): Promise<T>;
  inAgentTx<T>(shopId: string | null, fn: (q: Queryable) => Promise<T>): Promise<T>;
}

export type ActorType = "user" | "system" | "ai";

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
}

export function createTxRunner(pool: pg.Pool): TxRunner {
  async function run<T>(
    actor: ActorType,
    userId: string,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query("begin");
      await client.query(
        "select set_config('app.user_id', $1, true), set_config('app.shop_id', $2, true), set_config('app.actor_type', $3, true)",
        [userId, shopId, actor],
      );
      const result = await fn(client);
      await client.query("commit");
      return result;
    } catch (err) {
      try {
        await client.query("rollback");
      } catch {
        broken = true; // connection is unusable: destroy it instead of returning it to the pool
      }
      throw err;
    } finally {
      client.release(broken);
    }
  }

  return {
    inUserTx: (userId, fn) => run("user", userId, "", fn),
    inShopTx: (userId, shopId, fn) => run("user", userId, shopId, fn),
    inJobTx: (shopId, fn) => run("system", "", shopId ?? "", fn),
    inAgentTx: (shopId, fn) => run("ai", "", shopId ?? "", fn),
  };
}

/**
 * Startup guard: the API role must be subject to row level security. If DATABASE_URL points at
 * postgres or service_role, every tenant policy would be skipped silently, so we refuse to run.
 */
export async function assertRlsEnforced(pool: pg.Pool): Promise<string> {
  const { rows } = await pool.query<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }>(
    "select rolname, rolsuper, rolbypassrls from pg_roles where rolname = current_user",
  );
  const row = rows[0];
  if (!row) throw new Error("could not read the current database role");
  if (row.rolsuper || row.rolbypassrls) {
    throw new Error(
      `database role "${row.rolname}" bypasses row level security. Use the app_api role in DATABASE_URL.`,
    );
  }
  return row.rolname;
}
