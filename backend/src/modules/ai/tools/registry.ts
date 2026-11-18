import {
  FORBIDDEN_TOOL_KEYS,
  MIN_AUTONOMY,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  RISK_CLASSES,
} from "@chatdukan/shared";
import type { AgentScope, RiskClass } from "@chatdukan/shared";
import { z } from "zod";

/**
 * Tool registry SKELETON (docs/05 section 6). It says what a tool IS and what the rules are; there is no
 * executor, no tool and no model call in phase 8A. Phase 33A adds the executor and the first tools.
 * Tools are defined in code and registered at startup; a tool is callable only when registered AND granted AND
 * allowed by the autonomy level AND not switched off AND the human principal holds its permission
 * (evaluateToolAccess, access.ts).
 */

export const TOOL_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

export interface ToolDefinition {
  /** Stable name, for example "shop.sales_summary". */
  key: string;
  /** A tool has exactly one scope. */
  scope: AgentScope;
  riskClass: RiskClass;
  /** Zod object that REJECTS unknown fields (use .strict()). */
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
  /** Existing shop permission (shop tools) or platform permission (platform tools) the human principal must hold. */
  requiredPermission: string;
  /** For bounded_write: names of the limit settings the executor checks (stored in ai_tool_grants.limits). */
  limits: readonly string[];
  /** How a repeated call is recognized (docs/05 section 6). Phase 33A defines the keys. */
  idempotency: "run_and_call_index" | "none_read_only";
}

export class ToolRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolRegistryError";
  }
}

function isStrictObject(schema: z.ZodType): boolean {
  if (!(schema instanceof z.ZodObject)) return false;
  // A strict object reports unknown keys. This probe works whatever the required fields are.
  const result = schema.safeParse({ __probe_unknown_field__: 1 });
  return !result.success && result.error.issues.some((i) => i.code === "unrecognized_keys");
}

/** Throws on the first rule a definition breaks. Also used by the CI test over the real registry. */
export function validateToolDefinition(tool: ToolDefinition): void {
  const fail = (why: string): never => {
    throw new ToolRegistryError(`tool ${tool.key}: ${why}`);
  };
  if (!TOOL_KEY.test(tool.key) || tool.key.length > 80)
    fail("bad key (dotted lowercase name, at most 80 characters)");
  if ((FORBIDDEN_TOOL_KEYS as readonly string[]).includes(tool.key))
    fail("this key is on the forbidden list and can never be registered");
  if (!RISK_CLASSES.includes(tool.riskClass)) fail("unknown risk class");
  if (tool.riskClass === "forbidden")
    fail("risk class forbidden cannot be registered (it exists only as a documented denial)");
  if (tool.scope !== "shop" && tool.scope !== "platform") fail("scope must be shop or platform");
  if (!isStrictObject(tool.inputSchema))
    fail("inputSchema must be a strict object (unknown fields rejected)");
  if (!(tool.outputSchema instanceof z.ZodType)) fail("outputSchema is missing");
  const allowed: readonly string[] = tool.scope === "shop" ? PERMISSIONS : PLATFORM_PERMISSIONS;
  if (!allowed.includes(tool.requiredPermission))
    fail(`requiredPermission must be a ${tool.scope} permission`);
  if (tool.riskClass === "bounded_write" && tool.limits.length === 0)
    fail("a bounded_write tool must name its limits");
  if (tool.riskClass !== "bounded_write" && tool.limits.length > 0)
    fail("only bounded_write tools have limits");
  if (tool.riskClass === "read" && tool.idempotency !== "none_read_only")
    fail("a read tool needs no idempotency key");
  if (tool.riskClass !== "read" && tool.idempotency === "none_read_only")
    fail("a tool that writes needs an idempotency rule");
  if (MIN_AUTONOMY[tool.riskClass] === null) fail("risk class has no autonomy level");
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): void {
    validateToolDefinition(tool);
    if (this.tools.has(tool.key))
      throw new ToolRegistryError(`tool ${tool.key} is registered twice`);
    this.tools.set(tool.key, tool);
  }

  get(key: string): ToolDefinition | undefined {
    return this.tools.get(key);
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }
}

/** The real registry. Empty in phase 8A on purpose; tools are added with the phase that needs them (33A and later). */
export const toolRegistry = new ToolRegistry();
