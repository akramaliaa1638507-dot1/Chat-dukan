import { ASSISTANT_TOOL_CATALOG, ASSISTANT_TOOL_KEYS, MIN_AUTONOMY } from "@chatdukan/shared";
import type { AgentStatus, AssistantSetupResponse, SetAssistantRequest } from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { AgentRow, GrantRow, SetupRepo } from "./repo.js";

/**
 * Phase 125 (old name 39A, part 4b): what a person with `ai.manage` can do to the merchant assistant of their shop.
 *   - read the set-up: the assistant (if any) and every tool of the catalog with whether it is granted and whether it is really usable now;
 *   - switch the assistant on, pause it or switch it off, with an autonomy level of 0 or 1 (the first call creates the assistant);
 *   - grant a catalog tool or take the grant away.
 * Rules that matter:
 *   - only a person: every call runs in a shop transaction of the person (the triggers of migration 6 refuse any other actor);
 *   - only tools of the catalog can be granted, and only on the assistant of this shop; no limits are set (no tool of the catalog is bounded);
 *   - nothing is deleted; a change that changes nothing writes nothing (no version bump, no audit row);
 *   - the assistant never reaches this code: it has no tool for it and no route.
 */
export interface SetupService {
  get(userId: string, shopId: string): Promise<AssistantSetupResponse>;
  setAssistant(userId: string, shopId: string, input: SetAssistantRequest, requestId?: string): Promise<AssistantSetupResponse>;
  setToolGrant(userId: string, shopId: string, toolKey: string, enabled: boolean, requestId?: string): Promise<AssistantSetupResponse>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, { get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")) });
export const unavailableSetupService: SetupService = unavailable<SetupService>();

export function mapSetupDbError(err: unknown): unknown {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "42501" || code === "CD020") return new HttpError(403, "forbidden", "You may not change the assistant of this shop");
  if (code === "CD022") return new HttpError(409, "grant_mismatch", "The grant does not belong to the assistant of this shop");
  return err;
}

export function toSetup(agent: AgentRow | null, grants: readonly GrantRow[]): AssistantSetupResponse {
  const enabled = new Set(grants.filter((g) => g.enabled).map((g) => g.toolKey));
  const live = agent !== null && agent.status === "active";
  return {
    assistant: agent ? { status: agent.status, autonomy_level: agent.autonomyLevel, config_version: agent.configVersion } : null,
    tools: ASSISTANT_TOOL_CATALOG.map((t) => {
      const min = MIN_AUTONOMY[t.risk_class] ?? 99;
      const on = enabled.has(t.key);
      return { key: t.key, risk_class: t.risk_class, required_permission: t.required_permission, min_autonomy: min, enabled: on, usable: on && live && agent.autonomyLevel >= min };
    }),
  };
}

export function createSetupService(deps: { tx: TxRunner; repo: SetupRepo }): SetupService {
  const { tx, repo } = deps;
  const inShop = async <T>(userId: string, shopId: string, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await tx.inShopTx(userId, shopId, fn);
    } catch (err) {
      throw mapSetupDbError(err);
    }
  };
  const view = async (q: Queryable, shopId: string, agent: AgentRow | null): Promise<AssistantSetupResponse> => toSetup(agent, agent ? await repo.grants(q, shopId, agent.id) : []);

  return {
    get: (userId, shopId) =>
      inShop(userId, shopId, async (q) => view(q, shopId, await repo.agent(q, shopId))),

    setAssistant: (userId, shopId, input, requestId) =>
      inShop(userId, shopId, async (q) => {
        const status: AgentStatus = input.status;
        const before = await repo.agent(q, shopId);
        let after: AgentRow;
        if (!before) {
          after = await repo.createAgent(q, shopId, status, input.autonomy_level);
        } else if (before.status === status && before.autonomyLevel === input.autonomy_level) {
          return view(q, shopId, before);
        } else {
          const updated = await repo.updateAgent(q, shopId, before.id, status, input.autonomy_level);
          if (!updated) throw new HttpError(404, "assistant_not_found", "The assistant of this shop was not found");
          after = updated;
        }
        await writeAudit(q, {
          shopId, actor: { type: "user", id: userId }, action: "ai_assistant.update", entityType: "ai_agent", entityId: after.id,
          before: before ? { status: before.status, autonomy_level: before.autonomyLevel } : null, after: { status: after.status, autonomy_level: after.autonomyLevel, config_version: after.configVersion },
          ...(requestId ? { requestId } : {}),
        });
        return view(q, shopId, after);
      }),

    setToolGrant: (userId, shopId, toolKey, enabled, requestId) =>
      inShop(userId, shopId, async (q) => {
        if (!ASSISTANT_TOOL_KEYS.includes(toolKey)) throw new HttpError(404, "tool_not_found", "This tool cannot be granted");
        const agent = await repo.agent(q, shopId);
        if (!agent) throw new HttpError(409, "assistant_not_set_up", "Set up the assistant of this shop first");
        const current = (await repo.grants(q, shopId, agent.id)).find((g) => g.toolKey === toolKey);
        if ((current?.enabled ?? false) !== enabled) {
          await repo.setGrant(q, shopId, agent.id, toolKey, enabled, userId);
          await writeAudit(q, {
            shopId, actor: { type: "user", id: userId }, action: "ai_tool_grant.set", entityType: "ai_agent", entityId: agent.id,
            before: { tool_key: toolKey, enabled: current?.enabled ?? false }, after: { tool_key: toolKey, enabled }, ...(requestId ? { requestId } : {}),
          });
        }
        return view(q, shopId, agent);
      }),
  };
}
