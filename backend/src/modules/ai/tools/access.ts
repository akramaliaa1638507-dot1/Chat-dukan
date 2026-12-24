import { MIN_AUTONOMY } from "@chatdukan/shared";
import type { AgentKind, AgentScope, AgentStatus, AutonomyLevel } from "@chatdukan/shared";
import { FORBIDDEN_TOOL_KEYS } from "@chatdukan/shared";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

export interface AgentState {
  scope: AgentScope;
  shopId: string | null;
  kind: AgentKind;
  status: AgentStatus;
  autonomyLevel: AutonomyLevel;
}

export interface GrantState {
  enabled: boolean;
}

/** Who a run acts for (docs/05 section 4.2). */
export type Principal =
  /** A signed-in person: effective authority is limited by what THEY may do. */
  | { kind: "human"; permissions: readonly string[] }
  /** A schedule a human configured: read-only authority only. */
  | { kind: "schedule" }
  /** A customer talking to the shop's customer chat agent: only the agent's own grants. */
  | { kind: "customer" };

export type DenyReason =
  | "forbidden_tool"
  | "tool_not_registered"
  | "scope_mismatch"
  | "agent_not_active"
  | "kill_switch"
  | "no_grant"
  | "grant_disabled"
  | "autonomy_too_low"
  | "principal_not_allowed"
  | "human_lacks_permission";

export type Access =
  { allowed: true; mode: "execute" | "propose" } | { allowed: false; reason: DenyReason };

/**
 * The effective authority of one tool call, computed by the server and never by the model (docs/05 section 4.2).
 * Pure function: the caller supplies the facts (agent row, grant row, kill switch answer, principal). The order of
 * checks is part of the contract; the FIRST failing rule is the reason. `blocked` must come from isAiBlocked, which
 * fails closed.
 * Sensitive tools never execute here: the answer is "propose" (a human approves the proposal, phase 33C).
 */
export function evaluateToolAccess(input: {
  registry: ToolRegistry;
  toolKey: string;
  agent: AgentState;
  /** The run's shop (from the verified context). Null for platform runs. */
  runShopId: string | null;
  grant: GrantState | null;
  blocked: boolean;
  principal: Principal;
}): Access {
  const deny = (reason: DenyReason): Access => ({ allowed: false, reason });
  const { agent, principal } = input;

  if ((FORBIDDEN_TOOL_KEYS as readonly string[]).includes(input.toolKey))
    return deny("forbidden_tool");
  const tool: ToolDefinition | undefined = input.registry.get(input.toolKey);
  if (!tool) return deny("tool_not_registered");

  // Scope: a shop tool for a shop agent of THIS shop, a platform tool for a platform agent. Nothing crosses.
  if (tool.scope !== agent.scope) return deny("scope_mismatch");
  if (agent.scope === "shop" && (agent.shopId === null || agent.shopId !== input.runShopId))
    return deny("scope_mismatch");
  if (agent.scope === "platform" && (agent.shopId !== null || input.runShopId !== null))
    return deny("scope_mismatch");

  if (agent.status !== "active") return deny("agent_not_active");
  if (input.blocked) return deny("kill_switch");
  if (!input.grant) return deny("no_grant");
  if (!input.grant.enabled) return deny("grant_disabled");

  // Principal rules. A customer may only talk to the customer chat agent.
  if (principal.kind === "customer" && agent.kind !== "customer_chat")
    return deny("principal_not_allowed");
  if (principal.kind !== "customer" && agent.kind === "customer_chat")
    return deny("principal_not_allowed");

  // Autonomy: the agent's level, capped at read-only for scheduled runs.
  const level = principal.kind === "schedule" ? 0 : agent.autonomyLevel;
  const minimum = MIN_AUTONOMY[tool.riskClass];
  if (minimum === null || level < minimum) return deny("autonomy_too_low");

  // The human's own permission is part of the intersection.
  if (principal.kind === "human" && !principal.permissions.includes(tool.requiredPermission))
    return deny("human_lacks_permission");

  return { allowed: true, mode: tool.riskClass === "sensitive" ? "propose" : "execute" };
}
