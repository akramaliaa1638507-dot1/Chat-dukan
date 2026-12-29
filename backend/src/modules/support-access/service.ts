import { adminSupportViewRequestSchema, type AdminSupportView, type SupportAccessRequest, type SupportAccessState } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "../platform-admin/service.js";

/** Phase 252. The database checks the permission, the grant and the staff role, and writes the access log. */
export interface SupportAccessService {
  state(userId: string, shopId: string): Promise<SupportAccessState>;
  set(userId: string, shopId: string, body: SupportAccessRequest, requestId?: string): Promise<SupportAccessState>;
  view(userId: string, body: unknown): Promise<AdminSupportView>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableSupportAccessService: SupportAccessService = { state: down, set: down, view: down };

export function createSupportAccessService(deps: { tx: Pick<TxRunner, "inUserTx" | "inShopTx"> }): SupportAccessService {
  const read = async (q: Queryable, shopId: string): Promise<SupportAccessState> => {
    const { rows } = await q.query<{ v: SupportAccessState }>("select private.support_access_state($1) as v", [shopId]);
    return (rows[0] as { v: SupportAccessState }).v;
  };
  return {
    state: (userId, shopId) => deps.tx.inShopTx(userId, shopId, (q) => read(q, shopId)),
    set: (userId, shopId, body, requestId) =>
      deps.tx.inShopTx(userId, shopId, async (q) => {
        await q.query("select private.support_access_set($1, $2)", [shopId, body.hours]);
        await writeAudit(q, {
          shopId, actor: { type: "user", id: userId }, action: body.hours === 0 ? "support.access.revoke" : "support.access.grant", entityType: "shop", entityId: shopId,
          before: null, after: { hours: body.hours },
          ...(requestId ? { requestId } : {}),
        });
        return read(q, shopId);
      }),
    async view(userId, body) {
      const parsed = adminSupportViewRequestSchema.safeParse(body);
      if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
      try {
        return await deps.tx.inUserTx(userId, async (q) => {
          const { rows } = await q.query<{ v: AdminSupportView }>("select private.admin_support_view($1, $2) as v", [parsed.data.shop_id, parsed.data.reason]);
          return (rows[0] as { v: AdminSupportView }).v;
        });
      } catch (err) {
        throw mapAdminDbError(err);
      }
    },
  };
}
