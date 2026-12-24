import type {
  Budget,
  BudgetList,
  KillSwitchList,
  SetBudgetRequest,
  SetKillSwitchRequest,
  Usage,
} from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { LimitsRepo } from "./repo.js";

export interface LimitsService {
  usage(userId: string, shop: { id: string }, days: number): Promise<Usage>;
  listBudgets(userId: string, shop: { id: string }): Promise<BudgetList>;
  setBudget(
    userId: string,
    shop: { id: string },
    body: SetBudgetRequest,
    requestId?: string,
  ): Promise<BudgetList>;
  listSwitches(userId: string, shop: { id: string }): Promise<KillSwitchList>;
  setSwitch(
    userId: string,
    shop: { id: string },
    body: SetKillSwitchRequest,
    requestId?: string,
  ): Promise<KillSwitchList>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableLimitsService: LimitsService = unavailable<LimitsService>();

/** Counts and sums come back from PostgreSQL as strings (bigint). Money stays an integer: a value past the safe range is refused, never rounded. */
export function toInt(v: string | number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("ai limits: number out of range");
  return n;
}
const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : d);

/** Database refusals become clear answers (check constraints of ai_budgets). Anything else goes to the error handler. */
export function mapLimitsDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "23514")
    return new HttpError(
      422,
      "validation_error",
      "The values do not meet the rules of the database",
    );
  return err;
}

/**
 * Budgets, kill switches and usage of one shop (phase 33-1). Every call is ONE shop transaction by the verified user. A change writes
 * its audit row in the same transaction (docs/05 section 12 item 3). The shop switch only blocks: the platform switches and the
 * environment switch are not on this API, and releasing here never lifts them (the gateway asks all of them, any match blocks).
 * Setting a budget never changes `ai_runs`; a lower limit simply stops the next call (checked by the gateway before each call).
 */
export function createLimitsService(deps: { tx: TxRunner; repo: LimitsRepo }): LimitsService {
  const { tx, repo } = deps;

  const budgetList = async (
    q: Parameters<LimitsRepo["currency"]>[0],
    shopId: string,
  ): Promise<BudgetList> => ({
    currency: await repo.currency(q, shopId),
    budgets: (await repo.listBudgets(q, shopId)).map((r): Budget => ({
      id: r.id,
      agent_kind: r.agent_kind,
      period: r.period,
      limit_micros: toInt(r.limit_micros),
      max_run_micros: toInt(r.max_run_micros),
      max_steps: r.max_steps,
      spent_micros: toInt(r.spent_micros),
    })),
  });
  const switchList = async (
    q: Parameters<LimitsRepo["currency"]>[0],
    shopId: string,
  ): Promise<KillSwitchList> => ({
    switches: (await repo.listSwitches(q, shopId)).map((r) => ({
      id: r.id,
      agent_kind: r.agent_kind,
      state: r.state,
      reason: r.reason,
      set_at: iso(r.set_at),
    })),
  });

  return {
    usage: (userId, shop, days) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const [currency, kinds, statuses, byDay] = await Promise.all([
          repo.currency(q, shop.id),
          repo.usageByKind(q, shop.id, days),
          repo.usageByStatus(q, shop.id, days),
          repo.usageByDay(q, shop.id, days),
        ]);
        const by_kind = kinds.map((k) => ({
          agent_kind: k.agent_kind,
          runs: toInt(k.runs),
          cost_micro: toInt(k.cost_micro),
          input_tokens: toInt(k.input_tokens),
          output_tokens: toInt(k.output_tokens),
        }));
        return {
          days,
          currency,
          by_kind,
          total_cost_micro: by_kind.reduce((s, k) => s + k.cost_micro, 0),
          total_runs: by_kind.reduce((s, k) => s + k.runs, 0),
          by_status: statuses.map((s) => ({ status: s.status, runs: toInt(s.runs) })),
          by_day: byDay.map((d) => ({
            day: d.day,
            runs: toInt(d.runs),
            cost_micro: toInt(d.cost_micro),
          })),
        };
      }),

    listBudgets: (userId, shop) => tx.inShopTx(userId, shop.id, (q) => budgetList(q, shop.id)),

    setBudget: (userId, shop, body, requestId) =>
      tx
        .inShopTx(userId, shop.id, async (q) => {
          const before = await repo.budgetBefore(q, shop.id, body.agent_kind, body.period);
          const row = await repo.upsertBudget(q, shop.id, {
            agentKind: body.agent_kind,
            period: body.period,
            limit: body.limit_micros,
            maxRun: body.max_run_micros,
            maxSteps: body.max_steps,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "ai.budget.set",
            entityType: "ai_budget",
            entityId: row.id,
            before: before
              ? {
                  limit_micros: toInt(before.limit_micros),
                  max_run_micros: toInt(before.max_run_micros),
                  max_steps: before.max_steps,
                }
              : null,
            after: {
              agent_kind: body.agent_kind,
              period: body.period,
              limit_micros: body.limit_micros,
              max_run_micros: body.max_run_micros,
              max_steps: body.max_steps,
            },
            ...(requestId ? { requestId } : {}),
          });
          return budgetList(q, shop.id);
        })
        .catch((err: unknown) => {
          throw mapLimitsDbError(err);
        }),

    listSwitches: (userId, shop) => tx.inShopTx(userId, shop.id, (q) => switchList(q, shop.id)),

    setSwitch: (userId, shop, body, requestId) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const kind = body.agent_kind ?? null;
        const before = await repo.switchBefore(q, shop.id, kind);
        const row = await repo.upsertSwitch(q, shop.id, {
          agentKind: kind,
          state: body.state,
          reason: body.reason,
          userId,
        });
        await writeAudit(q, {
          shopId: shop.id,
          actor: { type: "user", id: userId },
          action: body.state === "blocked" ? "ai.kill_switch.block" : "ai.kill_switch.release",
          entityType: "ai_kill_switch",
          entityId: row.id,
          before: before ? { state: before.state } : null,
          after: { agent_kind: kind, state: body.state },
          ...(requestId ? { requestId } : {}),
        });
        return switchList(q, shop.id);
      }),
  };
}
