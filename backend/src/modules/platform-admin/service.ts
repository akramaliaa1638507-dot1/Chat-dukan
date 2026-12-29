import { HttpError } from "../../problem.js";
import type { CostEntry, PlatformAdminRepo, ReportDetail, ReportSummary } from "./repo.js";
import { costInputSchema, costsQuerySchema, idSchema, reportsQuerySchema } from "./schemas.js";

/**
 * Phase 96: the admin API of the Company AI reports and hand-entered costs, as a service. The route (phase 97) only validates the request shape,
 * takes the person from the verified token and calls this. The database decides who may do what (migration 44: an active admin with MFA; reports for
 * finance, engineer and super_admin; costs for finance and super_admin), so a wrong role is a plain 403 that does not say whether the person is staff.
 * Entry and correction write no audit row of a shop (there is no shop): the cost table is its own history (who, when, and the superseded chain).
 */
export interface PlatformAdminService {
  /** The caller's admin role, or null when the person is not an active admin with MFA. */
  whoami(userId: string): Promise<{ role: string | null }>;
  listReports(userId: string, query: unknown): Promise<ReportSummary[]>;
  getReport(userId: string, id: string): Promise<ReportDetail>;
  listCosts(userId: string, query: unknown): Promise<CostEntry[]>;
  enterCost(userId: string, body: unknown): Promise<{ id: string }>;
  correctCost(userId: string, oldId: string, body: unknown): Promise<{ id: string }>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, { get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")) });
export const unavailablePlatformAdminService: PlatformAdminService = unavailable<PlatformAdminService>();

const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(422, "validation_error", "Validation failed", undefined, {}, issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));

/** Database refusals of migration 44 become clear answers. Anything else goes to the error handler. */
export function mapAdminDbError(err: unknown): unknown {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "CD070") return new HttpError(403, "forbidden", "Not allowed");
  if (code === "CD071") return new HttpError(404, "not_found", "Not found");
  if (code === "CD072") return new HttpError(409, "already_corrected", "This entry was already corrected; correct the newer one");
  if (code === "CD074") return new HttpError(409, "shop_closed", "This shop is closed");
  if (code === "CD075") return new HttpError(409, "shop_not_running", "This shop is suspended or closed");
  if (code === "CD076") return new HttpError(409, "job_not_retryable", "This job cannot be retried");
  if (code === "CD077") return new HttpError(409, "no_support_grant", "The shop has not allowed support access");
  if (code === "CD067" || code === "23514" || code === "22P02") return new HttpError(422, "validation_error", "The values do not meet the rules of the database");
  return err;
}

async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw mapAdminDbError(err);
  }
}

export function createPlatformAdminService(deps: { repo: PlatformAdminRepo }): PlatformAdminService {
  const { repo } = deps;
  const parseId = (id: string): string => {
    const p = idSchema.safeParse(id);
    if (!p.success) throw new HttpError(404, "not_found", "Not found");
    return p.data;
  };
  return {
    whoami: async (userId) => ({ role: await guarded(() => repo.role(userId)) }),
    async listReports(userId, query) {
      const p = reportsQuerySchema.safeParse(query);
      if (!p.success) throw invalid(p.error.issues);
      return guarded(() => repo.listReports(userId, p.data));
    },
    getReport: (userId, id) => guarded(() => repo.getReport(userId, parseId(id))),
    async listCosts(userId, query) {
      const p = costsQuerySchema.safeParse(query);
      if (!p.success) throw invalid(p.error.issues);
      return guarded(() => repo.listCosts(userId, p.data));
    },
    async enterCost(userId, body) {
      const p = costInputSchema.safeParse(body);
      if (!p.success) throw invalid(p.error.issues);
      return { id: await guarded(() => repo.enterCost(userId, p.data)) };
    },
    async correctCost(userId, oldId, body) {
      const id = parseId(oldId);
      const p = costInputSchema.safeParse(body);
      if (!p.success) throw invalid(p.error.issues);
      return { id: await guarded(() => repo.correctCost(userId, id, p.data)) };
    },
  };
}
