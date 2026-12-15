import type { AgentStatus } from "@chatdukan/shared";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 125 (old name 39A, part 4b): storage for the shop's set-up of its merchant assistant. Runs on the Queryable of an open shop transaction of a PERSON
 * (the guard triggers of migration 6 refuse any other actor). Only two tables are written: `ai_agents` (the one `merchant_assistant` row of the shop) and
 * `ai_tool_grants`. Nothing is ever deleted: an assistant is switched off and a grant is disabled.
 */
export interface AgentRow { id: string; status: AgentStatus; autonomyLevel: number; configVersion: number }
export interface GrantRow { toolKey: string; enabled: boolean }

export interface SetupRepo {
  agent(q: Queryable, shopId: string): Promise<AgentRow | null>;
  /** Creates the shop's merchant assistant, or returns the row that is already there. */
  createAgent(q: Queryable, shopId: string, status: AgentStatus, autonomyLevel: number): Promise<AgentRow>;
  updateAgent(q: Queryable, shopId: string, agentId: string, status: AgentStatus, autonomyLevel: number): Promise<AgentRow | null>;
  grants(q: Queryable, shopId: string, agentId: string): Promise<GrantRow[]>;
  setGrant(q: Queryable, shopId: string, agentId: string, toolKey: string, enabled: boolean, userId: string): Promise<GrantRow>;
}

interface AgentDb { id: string; status: AgentStatus; autonomy_level: number; config_version: number }
const toAgent = (r: AgentDb): AgentRow => ({ id: r.id, status: r.status, autonomyLevel: Number(r.autonomy_level), configVersion: Number(r.config_version) });
const AGENT_COLS = "id, status, autonomy_level, config_version";

export const pgSetupRepo: SetupRepo = {
  async agent(q, shopId) {
    const { rows } = await q.query<AgentDb>(`select ${AGENT_COLS} from public.ai_agents where shop_id = $1 and scope_type = 'shop' and kind = 'merchant_assistant'`, [shopId]);
    return rows[0] ? toAgent(rows[0]) : null;
  },
  async createAgent(q, shopId, status, autonomyLevel) {
    const ins = await q.query<AgentDb>(
      `insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level) values ('shop', $1, 'merchant_assistant', $2, $3)
       on conflict (shop_id, kind) do nothing returning ${AGENT_COLS}`,
      [shopId, status, autonomyLevel],
    );
    if (ins.rows[0]) return toAgent(ins.rows[0]);
    const { rows } = await q.query<AgentDb>(`select ${AGENT_COLS} from public.ai_agents where shop_id = $1 and scope_type = 'shop' and kind = 'merchant_assistant'`, [shopId]);
    if (!rows[0]) throw new Error("merchant assistant row missing after insert");
    return toAgent(rows[0]);
  },
  async updateAgent(q, shopId, agentId, status, autonomyLevel) {
    const { rows } = await q.query<AgentDb>(
      `update public.ai_agents set status = $3, autonomy_level = $4, config_version = config_version + 1
       where shop_id = $1 and id = $2 and kind = 'merchant_assistant' returning ${AGENT_COLS}`,
      [shopId, agentId, status, autonomyLevel],
    );
    return rows[0] ? toAgent(rows[0]) : null;
  },
  async grants(q, shopId, agentId) {
    const { rows } = await q.query<{ tool_key: string; enabled: boolean }>(
      "select tool_key, enabled from public.ai_tool_grants where shop_id = $1 and agent_id = $2 order by tool_key limit 200",
      [shopId, agentId],
    );
    return rows.map((r) => ({ toolKey: r.tool_key, enabled: r.enabled }));
  },
  async setGrant(q, shopId, agentId, toolKey, enabled, userId) {
    const { rows } = await q.query<{ tool_key: string; enabled: boolean }>(
      `insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id, enabled, granted_by) values ($2, $3, 'shop', $1, $4, $5)
       on conflict (agent_id, tool_key) do update set enabled = excluded.enabled, granted_by = excluded.granted_by
       returning tool_key, enabled`,
      [shopId, agentId, toolKey, enabled, userId],
    );
    const r = rows[0];
    if (!r) throw new Error("tool grant missing after upsert");
    return { toolKey: r.tool_key, enabled: r.enabled };
  },
};
