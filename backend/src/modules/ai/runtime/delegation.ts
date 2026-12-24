import type { AgentKind } from "@chatdukan/shared";

/**
 * Phase 33A-3c-2: the rules a hand-off from one agent to another must pass (docs/05 section 7.1f). PURE: no database, no clock, no model.
 * NOTHING calls it yet, because no hand-off exists: there is no tool that starts a run, and `startAgentRun` cannot be reached from the loop,
 * the executor or a tool (guard test). The day a hand-off is built (a later phase), it must ask `checkHandoff` BEFORE it starts the run, and
 * the answer is final. The rules are written and tested now so that the first hand-off cannot be built without them.
 *
 * The `chain` is every agent that already took part in this piece of work, the first one being the agent that was started by a message,
 * a schedule or a person. The `target` is the agent that would be started next. A reason code means REFUSED, null means allowed.
 *   bad_chain: no agent in the chain, or the same agent twice (a chain that already looped is never extended);
 *   circular: the target is already in the chain (this includes handing to yourself);
 *   too_deep: the chain would be longer than `MAX_DELEGATION_DEPTH` agents;
 *   other_shop: the target belongs to another shop, or one is a platform agent and the other is not (nothing crosses a scope);
 *   customer_root: the chain was started by a customer message (first agent is `customer_chat`) and the target is another kind: words of a
 *   customer must never steer an agent that acts for a person with permissions (the confused deputy);
 *   customer_target: the target is the customer chat agent but the chain was not started by a customer message: that agent only ever starts
 *   from a customer message.
 */
export const MAX_DELEGATION_DEPTH = 3;

export interface ChainAgent {
  agentId: string;
  /** Null for a platform agent. */
  shopId: string | null;
  kind: AgentKind;
}

export type HandoffDenied =
  "bad_chain" | "circular" | "too_deep" | "other_shop" | "customer_root" | "customer_target";

export function checkHandoff(
  chain: readonly ChainAgent[],
  target: ChainAgent,
): HandoffDenied | null {
  const first = chain[0];
  if (!first || new Set(chain.map((a) => a.agentId)).size !== chain.length) return "bad_chain";
  if (chain.some((a) => a.agentId === target.agentId)) return "circular";
  if (chain.length + 1 > MAX_DELEGATION_DEPTH) return "too_deep";
  if (chain.some((a) => a.shopId !== target.shopId)) return "other_shop";
  if (first.kind === "customer_chat" && target.kind !== "customer_chat") return "customer_root";
  if (first.kind !== "customer_chat" && target.kind === "customer_chat") return "customer_target";
  return null;
}
