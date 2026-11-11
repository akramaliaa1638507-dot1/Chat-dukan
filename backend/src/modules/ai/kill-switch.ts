import type { Queryable } from "../../db/pool.js";
import type { AgentKind, AgentScope } from "@chatdukan/shared";

/** Result of reading AI_DISABLED_SCOPES: which parts of the AI are off no matter what the database says. */
export function envBlocks(disabled: readonly string[], scope: AgentScope): boolean {
  if (disabled.includes("all")) return true;
  return scope === "platform" ? disabled.includes("platform") : disabled.includes("shops");
}

/**
 * The gateway's question before every model call and every tool call (docs/05 section 13 item 4): "is this blocked?".
 * FAIL CLOSED: the environment switch is checked first (no database needed), and ANY problem while asking the
 * database (error, missing answer, odd answer) counts as blocked.
 */
export async function isAiBlocked(
  q: Queryable,
  disabledScopes: readonly string[],
  target: { scope: AgentScope; shopId: string | null; agentKind: AgentKind; toolKey?: string },
): Promise<boolean> {
  if (envBlocks(disabledScopes, target.scope)) return true;
  if (target.scope === "shop" && target.shopId === null) return true;
  try {
    const { rows } = await q.query<{ blocked: unknown }>("select private.ai_is_blocked($1, $2, $3) as blocked", [
      target.scope === "shop" ? target.shopId : null,
      target.agentKind,
      target.toolKey ?? null,
    ]);
    return rows[0]?.blocked !== false;
  } catch {
    return true;
  }
}
