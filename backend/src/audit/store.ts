import { auditEntrySchema } from "@chatdukan/shared";
import type { AuditEntry, AuditPage } from "@chatdukan/shared";
import type { TxRunner } from "../db/pool.js";
import { HttpError } from "../problem.js";

export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 100;

/** Reading audit rows. Writing is writeAudit(), always inside the transaction of the change. */
export interface AuditStore {
  /** Newest first. `before` is an id from a previous page (exclusive). The shop must already be authorized. */
  listForShop(
    userId: string,
    shopId: string,
    opts: { limit: number; before: string | null },
  ): Promise<AuditPage>;
}

export const unavailableAuditStore: AuditStore = {
  listForShop: () =>
    Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
};

/** Shared by the SQL store and the test fake: turns `limit + 1` rows into a page. */
export function toPage(rows: AuditEntry[], limit: number): AuditPage {
  const entries = rows.slice(0, limit);
  const more = rows.length > limit;
  const last = entries[entries.length - 1];
  return { entries, next_before: more && last ? last.id : null };
}

export function pgAuditStore(tx: TxRunner): AuditStore {
  return {
    listForShop: (userId, shopId, opts) =>
      tx.inShopTx(userId, shopId, async (q) => {
        const { rows } = await q.query(
          `select id::text as id, created_at, actor_type, actor_id, agent_run_id, approved_by, action, entity_type,
                  entity_id, before, after, request_id
           from public.audit_logs
           where shop_id = $1 and scope_type = 'shop' and ($2::bigint is null or id < $2::bigint)
           order by id desc
           limit $3`,
          [shopId, opts.before, opts.limit + 1],
        );
        const parsed = rows.map((r) =>
          auditEntrySchema.parse({
            ...r,
            created_at:
              r["created_at"] instanceof Date
                ? (r["created_at"] as Date).toISOString()
                : r["created_at"],
          }),
        );
        return toPage(parsed, opts.limit);
      }),
  };
}
