import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AgentRow, GrantRow, SetupRepo } from "./repo.js";

/** Tests only. In-memory stand-ins for the setup repo and the transaction runner; the audit insert is recorded. SQL and the guard triggers are not tested here. */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OTHER_SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02";
export const USER = "11111111-1111-4111-8111-111111111111";

export function makeFake() {
  const state = {
    agents: new Map<string, AgentRow>(),
    grants: new Map<string, GrantRow>(),
    audits: [] as string[],
    txKinds: [] as string[],
    writes: [] as string[],
  };
  const gkey = (agent: string, tool: string): string => `${agent}:${tool}`;
  const repo: SetupRepo = {
    currency: async () => "PKR",
    agent: async (_q, shopId) => state.agents.get(shopId) ?? null,
    createAgent: async (_q, shopId, status, autonomyLevel) => {
      state.writes.push("createAgent");
      const existing = state.agents.get(shopId);
      if (existing) return existing;
      const row: AgentRow = { id: `agent-of-${shopId}`, status, autonomyLevel, configVersion: 1 };
      state.agents.set(shopId, row);
      return row;
    },
    updateAgent: async (_q, shopId, agentId, status, autonomyLevel) => {
      state.writes.push("updateAgent");
      const a = state.agents.get(shopId);
      if (!a || a.id !== agentId) return null;
      const row = { ...a, status, autonomyLevel, configVersion: a.configVersion + 1 };
      state.agents.set(shopId, row);
      return row;
    },
    grants: async (_q, _shopId, agentId) =>
      [...state.grants.entries()].filter(([k]) => k.startsWith(`${agentId}:`)).map(([, g]) => g),
    setGrant: async (_q, _shopId, agentId, toolKey, enabled, limits) => {
      state.writes.push("setGrant");
      const row = { toolKey, enabled, limits };
      state.grants.set(gkey(agentId, toolKey), row);
      return row;
    },
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        state.audits.push(
          String(
            (values ?? []).find(
              (v) => typeof v === "string" && /^ai_(assistant|tool_grant)\.[a-z_]+$/.test(v),
            ),
          ),
        );
      return { rows: [] as never[], rowCount: 0 };
    },
  };
  const tx: TxRunner = {
    inShopTx: (_u, _s, fn) => {
      state.txKinds.push("shop");
      return fn(q);
    },
    inJobTx: () => {
      throw new Error("not used: a person sets the assistant up");
    },
    inAgentTx: () => {
      throw new Error("not used: the AI never changes its own set-up");
    },
    inUserTx: () => {
      throw new Error("not used");
    },
  };
  return { repo, tx, state };
}
