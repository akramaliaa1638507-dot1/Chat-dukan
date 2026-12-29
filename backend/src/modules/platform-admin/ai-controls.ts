import { adminAiUsageQuerySchema, type AdminAiUsage, type AdminAiUsageDays, adminAiRunsQuerySchema, type AdminAiRunList, adminAiBudgetRequestSchema, adminAiCompanyBudgetRequestSchema, type AdminAiCompanyBudgetList, adminAiHoldRequestSchema, adminAiReleaseRequestSchema, adminAiShopQuerySchema, adminAiSwitchRequestSchema, type AdminAiShop, type AdminAiSwitchList } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { mapAdminDbError } from "./service.js";

/** Phase 247. The database decides who may (active admin with MFA and the right role) and writes the log. */
export interface AdminAiService {
  switches(userId: string): Promise<AdminAiSwitchList>;
  setSwitch(userId: string, body: unknown): Promise<void>;
  shop(userId: string, query: unknown): Promise<AdminAiShop>;
  setHold(userId: string, body: unknown): Promise<void>;
  setBudget(userId: string, body: unknown): Promise<void>;
  releaseBudget(userId: string, body: unknown): Promise<void>;
  runs(userId: string, query: unknown): Promise<AdminAiRunList>;
  usage(userId: string, query: unknown): Promise<AdminAiUsage>;
  companyBudget(userId: string): Promise<AdminAiCompanyBudgetList>;
  setCompanyBudget(userId: string, body: unknown): Promise<void>;
}

const down = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableAdminAiService: AdminAiService = { switches: down, setSwitch: down, shop: down, setHold: down, setBudget: down, releaseBudget: down, companyBudget: down, setCompanyBudget: down, runs: down, usage: down };

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(422, "validation_error", "Validation failed");
  return r.data;
}

export function createAdminAiService(deps: { tx: Pick<TxRunner, "inUserTx"> }): AdminAiService {
  const run = async <T>(userId: string, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await deps.tx.inUserTx(userId, fn);
    } catch (err) {
      throw mapAdminDbError(err);
    }
  };
  return {
    switches: (userId) => run(userId, async (q) => {
      const { rows } = await q.query<{ v: AdminAiSwitchList["switches"] }>("select private.admin_ai_switches() as v");
      return { switches: rows[0]?.v ?? [] };
    }),
    async setSwitch(userId, body) {
      const b = parse(adminAiSwitchRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_set_switch($1, $2, $3)", [b.target, b.blocked, b.reason]));
    },
    async shop(userId, query) {
      const { shop_id } = parse(adminAiShopQuerySchema, query);
      return run(userId, async (q) => {
        const { rows } = await q.query<{ v: AdminAiShop }>("select private.admin_ai_shop($1) as v", [shop_id]);
        return (rows[0] as { v: AdminAiShop }).v;
      });
    },
    async setHold(userId, body) {
      const b = parse(adminAiHoldRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_set_hold($1, $2, $3)", [b.shop_id, b.held, b.reason]));
    },
    async runs(userId, query) {
      const { failed } = parse(adminAiRunsQuerySchema, query) as { failed: "true" | "false" };
      return run(userId, async (q) => {
        const { rows } = await q.query<{ v: AdminAiRunList["runs"] }>("select private.admin_ai_runs($1) as v", [failed === "true"]);
        return { runs: rows[0]?.v ?? [] };
      });
    },
    async usage(userId, query) {
      const { days } = parse(adminAiUsageQuerySchema, query) as { days: AdminAiUsageDays };
      return run(userId, async (q) => {
        const { rows } = await q.query<{ v: AdminAiUsage }>("select private.admin_ai_usage($1) as v", [Number(days)]);
        return (rows[0] as { v: AdminAiUsage }).v;
      });
    },
    companyBudget: (userId) => run(userId, async (q) => {
      const { rows } = await q.query<{ v: AdminAiCompanyBudgetList["budgets"] }>("select private.admin_ai_company_budget() as v");
      return { budgets: rows[0]?.v ?? [] };
    }),
    async setCompanyBudget(userId, body) {
      const b = parse(adminAiCompanyBudgetRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_set_company_budget($1, $2, $3, $4, $5)", [b.period, b.limit_micros, b.max_run_micros, b.max_steps, b.reason]));
    },
    async releaseBudget(userId, body) {
      const b = parse(adminAiReleaseRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_release_budget($1, $2, $3, $4)", [b.shop_id, b.agent_kind, b.period, b.reason]));
    },
    async setBudget(userId, body) {
      const b = parse(adminAiBudgetRequestSchema, body);
      await run(userId, (q) => q.query("select private.admin_ai_set_budget($1, $2, $3, $4, $5, $6, $7)", [b.shop_id, b.agent_kind, b.period, b.limit_micros, b.max_run_micros, b.max_steps, b.reason]));
    },
  };
}
