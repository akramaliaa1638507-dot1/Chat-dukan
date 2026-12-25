import type { TxRunner } from "../../../db/pool.js";
import type { Outbox } from "../../../jobs/outbox.js";
import { HttpError } from "../../../problem.js";
import { LOGISTICS_ADVICE_EVENT } from "./logistics-run.js";

export interface Advice { action: string; ask_for: string[]; created_at: string }
export interface LogisticsAdviceService {
  enabled(userId: string, shopId: string): Promise<boolean>;
  setEnabled(userId: string, shopId: string, enabled: boolean): Promise<void>;
  ask(userId: string, shopId: string, exceptionId: string, requestKey: string): Promise<"asked" | "already_advised">;
  advice(userId: string, shopId: string, exceptionId: string): Promise<Advice | null>;
  /** True when the run of this request has ended. The screen then knows that nothing more will come. */
  runEnded(userId: string, shopId: string, requestKey: string): Promise<boolean>;
}

const down = (): never => { throw new HttpError(503, "database_unavailable", "Database is not configured"); };
export const unavailableLogisticsAdviceService: LogisticsAdviceService = { enabled: async () => down(), setEnabled: async () => down(), ask: async () => down(), advice: async () => down(), runEnded: async () => down() };

const TOOLS = ["logistics.exception_context", "logistics.exception_advise"];
const ADVICE = "select action, ask_for, created_at from public.delivery_exception_advice where shop_id = $1 and exception_id = $2";
type AdviceDb = { action: string; ask_for: string[]; created_at: Date | string };

export function createLogisticsAdviceService(deps: { tx: TxRunner; outbox: Pick<Outbox, "enqueue"> }): LogisticsAdviceService {
  return {
    async enabled(userId, shopId) {
      const r = await deps.tx.inShopTx(userId, shopId, (q) => q.query("select 1 from public.ai_agents where shop_id = $1 and kind = 'logistics_exception' and status = 'active'", [shopId]));
      return r.rows.length > 0;
    },
    async setEnabled(userId, shopId, enabled) {
      await deps.tx.inShopTx(userId, shopId, async (q) => {
        const { rows } = await q.query<{ id: string }>(
          `insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level) values ('shop', $1, 'logistics_exception', $2, 1)
           on conflict (shop_id, kind) do update set status = excluded.status, autonomy_level = 1, config_version = ai_agents.config_version + 1 returning id`,
          [shopId, enabled ? "active" : "disabled"],
        );
        for (const tool of TOOLS) {
          await q.query(
            `insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id, enabled, limits, granted_by) values ($2, $3, 'shop', $1, $4, '{}'::jsonb, $5)
             on conflict (agent_id, tool_key) do update set enabled = excluded.enabled, granted_by = excluded.granted_by`,
            [shopId, rows[0]?.id, tool, enabled, userId],
          );
        }
      });
    },
    async ask(userId, shopId, exceptionId, requestKey) {
      return deps.tx.inShopTx(userId, shopId, async (q) => {
        const open = await q.query("select 1 from public.delivery_exceptions where shop_id = $1 and id = $2 and status = 'open'", [shopId, exceptionId]);
        if (!open.rows[0]) throw new HttpError(404, "not_found", "Not found");
        const old = (await q.query<AdviceDb>(ADVICE, [shopId, exceptionId])).rows[0];
        if (old && Date.now() - new Date(old.created_at).getTime() < 24 * 3_600_000) return "already_advised";
        const agent = await q.query("select 1 from public.ai_agents where shop_id = $1 and kind = 'logistics_exception' and status = 'active'", [shopId]);
        if (!agent.rows[0]) throw new HttpError(409, "conflict", "The logistics agent is not on");
        await deps.outbox.enqueue(q, {
          shopId, eventType: LOGISTICS_ADVICE_EVENT, idempotencyKey: `${LOGISTICS_ADVICE_EVENT}:${shopId}:${requestKey}`,
          aggregateType: "delivery_exception", aggregateId: exceptionId, threadKey: `logistics:${exceptionId}`,
          payload: { exceptionId, requestKey, userId },
        });
        return "asked";
      });
    },
    async runEnded(userId, shopId, requestKey) {
      const r = await deps.tx.inShopTx(userId, shopId, (q) => q.query<{ status: string }>("select status from public.ai_agent_runs where shop_id = $1 and agent_kind = 'logistics_exception' and trigger_ref = $2", [shopId, requestKey]));
      const status = r.rows[0]?.status;
      return status !== undefined && status !== "running";
    },
    async advice(userId, shopId, exceptionId) {
      const r = (await deps.tx.inShopTx(userId, shopId, (q) => q.query<AdviceDb>(ADVICE, [shopId, exceptionId]))).rows[0];
      return r ? { action: r.action, ask_for: r.ask_for, created_at: new Date(r.created_at).toISOString() } : null;
    },
  };
}
