import type { CustomerChatSetting } from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import { mapSetupDbError } from "./service.js";

/**
 * Phase 264: the shop switches AI replies to customers on or off. This is the only code that creates the `customer_chat` row of `ai_agents` (brief item 300).
 * A person's shop transaction only (the guard trigger of migration 6 refuses anyone else). On = status `active`, off = `disabled`. Nothing is deleted.
 */
export interface CustomerChatService {
  get(userId: string, shopId: string): Promise<CustomerChatSetting>;
  set(userId: string, shopId: string, enabled: boolean, requestId?: string): Promise<CustomerChatSetting>;
}

const unavailable = () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured"));
export const unavailableCustomerChatService: CustomerChatService = { get: unavailable, set: unavailable };

const READ = "select id, status from public.ai_agents where shop_id = $1 and scope_type = 'shop' and kind = 'customer_chat'";

const BUDGET = "select 1 from public.ai_budgets where scope_type = 'shop' and shop_id = $1 and agent_kind = 'customer_chat' limit 1";
const budgetSet = async (q: Queryable, shopId: string): Promise<boolean> => (await q.query(BUDGET, [shopId])).rows.length > 0;

export function createCustomerChatService(deps: { tx: TxRunner }): CustomerChatService {
  const inShop: TxRunner["inShopTx"] = async (userId, shopId, fn) => {
    try {
      return await deps.tx.inShopTx(userId, shopId, fn);
    } catch (err) {
      throw mapSetupDbError(err);
    }
  };
  return {
    get: (userId, shopId) =>
      inShop(userId, shopId, async (q) => ({ enabled: (await q.query<{ status: string }>(READ, [shopId])).rows[0]?.status === "active", budget_set: await budgetSet(q, shopId) })),
    set: (userId, shopId, enabled, requestId) =>
      inShop(userId, shopId, async (q) => {
        const before = (await q.query<{ id: string; status: string }>(READ, [shopId])).rows[0];
        if ((before?.status === "active") === enabled) return { enabled, budget_set: await budgetSet(q, shopId) };
        const { rows } = await q.query<{ id: string }>(
          `insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level) values ('shop', $1, 'customer_chat', $2, 1)
           on conflict (shop_id, kind) do update set status = excluded.status, config_version = ai_agents.config_version + 1 returning id`,
          [shopId, enabled ? "active" : "disabled"],
        );
        const id = rows[0]?.id;
        if (!id) throw new Error("customer chat agent row missing after write");
        await writeAudit(q, {
          shopId, actor: { type: "user", id: userId }, action: "ai_customer_chat.update", entityType: "ai_agent", entityId: id,
          before: { enabled: !enabled }, after: { enabled }, ...(requestId ? { requestId } : {}),
        });
        return { enabled, budget_set: await budgetSet(q, shopId) };
      }),
  };
}
