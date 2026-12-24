import type { AgentStatus } from "@chatdukan/shared";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 125 (old name 39A, part 4b): storage for the shop's set-up of its merchant assistant. Runs on the Queryable of an open shop transaction of a PERSON
 * (the guard triggers of migration 6 refuse any other actor). Only two tables are written: `ai_agents` (the one `merchant_assistant` row of the shop) and
 * `ai_tool_grants`. Nothing is ever deleted: an assistant is switched off and a grant is disabled.
 */
export interface AgentRow {
  id: string;
  status: AgentStatus;
  autonomyLevel: number;
  configVersion: number;
}
export interface GrantRow {
  toolKey: string;
  enabled: boolean;
  limits: Record<string, number>;
}

export interface SetupRepo {
  /** The shop's currency, or null when none is set (phase 132). */
  currency(q: Queryable, shopId: string): Promise<string | null>;
  agent(q: Queryable, shopId: string): Promise<AgentRow | null>;
  /** Creates the shop's merchant assistant, or returns the row that is already there. */
  createAgent(
    q: Queryable,
    shopId: string,
    status: AgentStatus,
    autonomyLevel: number,
  ): Promise<AgentRow>;
  updateAgent(
    q: Queryable,
    shopId: string,
    agentId: string,
    status: AgentStatus,
    autonomyLevel: number,
  ): Promise<AgentRow | null>;
  grants(q: Queryable, shopId: string, agentId: string): Promise<GrantRow[]>;
  /** `limits` replaces the stored limits of the grant (phase 131); `{}` clears them. */
  setGrant(
    q: Queryable,
    shopId: string,
    agentId: string,
    toolKey: string,
    enabled: boolean,
    limits: Record<string, number>,
    userId: string,
  ): Promise<GrantRow>;
}

interface AgentDb {
  id: string;
  status: AgentStatus;
  autonomy_level: number;
  config_version: number;
}
const toAgent = (r: AgentDb): AgentRow => ({
  id: r.id,
  status: r.status,
  autonomyLevel: Number(r.autonomy_level),
  configVersion: Number(r.config_version),
});
const AGENT_COLS = "id, status, autonomy_level, config_version";

/** Only whole numbers under a name are kept; anything else in the stored json is ignored (the executor still refuses a bad limit). */
const toLimits = (raw: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (typeof raw === "object" && raw !== null)
    for (const [k, v] of Object.entries(raw))
      if (typeof v === "number" && Number.isInteger(v)) out[k] = v;
  return out;
};

export const pgSetupRepo: SetupRepo = {
  async currency(q, shopId) {
    const { rows } = await q.query<{ c: string | null }>(
      "select default_currency as c from public.shops where id = $1",
      [shopId],
    );
    return rows[0]?.c ?? null;
  },
  async agent(q, shopId) {
    const { rows } = await q.query<AgentDb>(
      `select ${AGENT_COLS} from public.ai_agents where shop_id = $1 and scope_type = 'shop' and kind = 'merchant_assistant'`,
      [shopId],
    );
    return rows[0] ? toAgent(rows[0]) : null;
  },
  async createAgent(q, shopId, status, autonomyLevel) {
    const ins = await q.query<AgentDb>(
      `insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level) values ('shop', $1, 'merchant_assistant', $2, $3)
       on conflict (shop_id, kind) do nothing returning ${AGENT_COLS}`,
      [shopId, status, autonomyLevel],
    );
    if (ins.rows[0]) return toAgent(ins.rows[0]);
    const { rows } = await q.query<AgentDb>(
      `select ${AGENT_COLS} from public.ai_agents where shop_id = $1 and scope_type = 'shop' and kind = 'merchant_assistant'`,
      [shopId],
    );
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
    const { rows } = await q.query<{ tool_key: string; enabled: boolean; limits: unknown }>(
      "select tool_key, enabled, limits from public.ai_tool_grants where shop_id = $1 and agent_id = $2 order by tool_key limit 200",
      [shopId, agentId],
    );
    return rows.map((r) => ({
      toolKey: r.tool_key,
      enabled: r.enabled,
      limits: toLimits(r.limits),
    }));
  },
  async setGrant(q, shopId, agentId, toolKey, enabled, limits, userId) {
    const { rows } = await q.query<{ tool_key: string; enabled: boolean; limits: unknown }>(
      `insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id, enabled, limits, granted_by) values ($2, $3, 'shop', $1, $4, $5::jsonb, $6)
       on conflict (agent_id, tool_key) do update set enabled = excluded.enabled, limits = excluded.limits, granted_by = excluded.granted_by
       returning tool_key, enabled, limits`,
      [shopId, agentId, toolKey, enabled, JSON.stringify(limits), userId],
    );
    const r = rows[0];
    if (!r) throw new Error("tool grant missing after upsert");
    return { toolKey: r.tool_key, enabled: r.enabled, limits: toLimits(r.limits) };
  },
};
