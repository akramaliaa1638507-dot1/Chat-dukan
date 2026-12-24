import type { AgentScope } from "@chatdukan/shared";
import { z } from "zod";
import type { ToolRegistry } from "../tools/registry.js";

/**
 * Phase 33A-3b-2: which tools a model is TOLD about (docs/05 section 7.1d). This is a hint list, not a permission: the executor still decides
 * every call (registered, input schema, kill switch, grant, principal, autonomy level, human permission). The list only keeps the model from
 * asking for things that could never run, so steps are not wasted on refusals. A tool is offered when ALL hold:
 *   - the agent has an enabled grant for it, it is registered, and its scope is the run's scope;
 *   - it has an `execute` function and a description (without them it would be refused or the model could only guess);
 *   - if it is `sensitive` it has a `summarize` function (33C-2: such a call becomes an action proposal a person approves, and the model gets
 *     "sent to a person for approval, it has not happened yet" back from `toolResultForModel`);
 *   - its input schema can be written as a JSON schema of at most `MAX_SCHEMA_CHARS` characters (anything else is left out, fail closed).
 * Sorted by key and cut at `MAX_OFFERED_TOOLS`, so the same agent always gets the same list.
 */
export interface ToolOffer {
  key: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MAX_OFFERED_TOOLS = 12;
export const MAX_SCHEMA_CHARS = 1500;

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> | null {
  try {
    const j = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<
      string,
      unknown
    >;
    delete j["$schema"];
    return JSON.stringify(j).length <= MAX_SCHEMA_CHARS ? j : null;
  } catch {
    return null;
  }
}

export function buildToolOffers(
  registry: Pick<ToolRegistry, "get">,
  grantedKeys: readonly string[],
  scope: AgentScope,
): ToolOffer[] {
  const out: ToolOffer[] = [];
  for (const key of [...new Set(grantedKeys)].sort()) {
    if (out.length >= MAX_OFFERED_TOOLS) break;
    const def = registry.get(key);
    if (
      !def ||
      def.scope !== scope ||
      !def.execute ||
      (def.riskClass === "sensitive" && !def.summarize) ||
      !def.description
    )
      continue;
    const inputSchema = jsonSchemaOf(def.inputSchema);
    if (inputSchema === null) continue;
    out.push({ key: def.key, description: def.description, inputSchema });
  }
  return out;
}
