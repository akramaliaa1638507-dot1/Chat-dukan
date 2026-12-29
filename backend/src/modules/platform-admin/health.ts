import type { AdminHealth } from "@chatdukan/shared";
import type { TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { healthChecks, type HealthMeasures } from "./health-rules.js";
import { mapAdminDbError } from "./service.js";

/** Phase 254. The database decides who may read the figures; the limits are applied here. */
export interface AdminHealthService {
  checks(userId: string): Promise<AdminHealth>;
}

export const unavailableAdminHealthService: AdminHealthService = { checks: () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")) };

export function createAdminHealthService(deps: { tx: Pick<TxRunner, "inUserTx">; now?: () => Date }): AdminHealthService {
  return {
    async checks(userId) {
      try {
        return await deps.tx.inUserTx(userId, async (q) => {
          const { rows } = await q.query<{ v: HealthMeasures }>("select private.admin_health() as v");
          const measures = rows[0]?.v;
          // No figures must never look like "all is well".
          if (!measures) throw new HttpError(503, "database_unavailable", "Health figures are not available");
          return { checked_at: (deps.now?.() ?? new Date()).toISOString(), checks: healthChecks(measures) };
        });
      } catch (err) {
        throw err instanceof HttpError ? err : mapAdminDbError(err);
      }
    },
  };
}
