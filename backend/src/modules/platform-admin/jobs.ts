import { adminRetryJobRequestSchema, type AdminDeadJobList } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "./service.js";

/** Phase 251. The database decides who may, refuses a stopped shop and writes the log. */
export interface AdminJobsService {
  dead(userId: string): Promise<AdminDeadJobList>;
  retry(userId: string, body: unknown): Promise<void>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableAdminJobsService: AdminJobsService = { dead: down, retry: down };

export function createAdminJobsService(deps: { tx: Pick<TxRunner, "inUserTx"> }): AdminJobsService {
  const run = async <T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await deps.tx.inUserTx(userId, fn);
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  return {
    dead: (userId) => run(userId, async (q) => {
      const { rows } = await q.query<{ v: AdminDeadJobList["jobs"] }>("select private.admin_dead_jobs() as v");
      return { jobs: rows[0]?.v ?? [] };
    }),
    async retry(userId, body) {
      const parsed = adminRetryJobRequestSchema.safeParse(body);
      if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
      const b = parsed.data;
      await run(userId, (q) => q.query("select private.admin_retry_dead_job($1, $2, $3)", [b.source, b.id, b.reason]));
    },
  };
}
