import { adminShopStateQuerySchema, adminShopSuspendRequestSchema, type AdminShopState } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "./service.js";

/** Phase 250. The database decides who may (super_admin changes) and writes the log. */
export interface AdminShopsService {
  state(userId: string, query: unknown): Promise<AdminShopState>;
  setSuspended(userId: string, body: unknown): Promise<void>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableAdminShopsService: AdminShopsService = { state: down, setSuspended: down };

export function createAdminShopsService(deps: { tx: Pick<TxRunner, "inUserTx"> }): AdminShopsService {
  const run = async <T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await deps.tx.inUserTx(userId, fn);
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  return {
    async state(userId, query) {
      const parsed = adminShopStateQuerySchema.safeParse(query);
      if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
      return run(userId, async (q) => {
        const { rows } = await q.query<{ v: AdminShopState }>("select private.admin_shop_state($1) as v", [parsed.data.shop_id]);
        return (rows[0] as { v: AdminShopState }).v;
      });
    },
    async setSuspended(userId, body) {
      const parsed = adminShopSuspendRequestSchema.safeParse(body);
      if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
      const b = parsed.data;
      await run(userId, (q) => q.query("select private.admin_set_shop_suspended($1, $2, $3)", [b.shop_id, b.suspended, b.reason]));
    },
  };
}
