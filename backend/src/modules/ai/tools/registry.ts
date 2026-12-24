import {
  FORBIDDEN_TOOL_KEYS,
  MIN_AUTONOMY,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  RISK_CLASSES,
} from "@chatdukan/shared";
import type { AgentScope, RiskClass } from "@chatdukan/shared";
import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { proposableToolProblem, proposalInputShapeProblem } from "../proposals/rules.js";

/**
 * Tool registry SKELETON (docs/05 section 6). It says what a tool IS and what the rules are; there is no
 * executor, no tool and no model call in phase 8A. Phase 33A adds the executor and the first tools.
 * Tools are defined in code and registered at startup; a tool is callable only when registered AND granted AND
 * allowed by the autonomy level AND not switched off AND the human principal holds its permission
 * (evaluateToolAccess, access.ts).
 */

export const TOOL_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/**
 * What a tool's `execute` receives (phase 33A-2). `q` is the ONE transaction of the call (actor `ai`, shop of the run): an effect written
 * through it and the tool call record and audit row commit or roll back together. A tool calls a service layer function with `q` and
 * never a repo or an outside service directly. `limits` are the numbers of the grant for a bounded_write tool.
 */
export interface ToolContext {
  q: Queryable;
  shopId: string;
  agentId: string;
  runId: string;
  /** 1-based number of this call in the run; with the run id it is the idempotency key of the effect. */
  callIndex: number;
  /**
   * Phase 33C-3b-1. The key an effect must use to happen at most once: `<runId>:<callIndex>` for a call of the run, `proposal:<proposalId>` when
   * the call is the execution of an approved proposal. A tool that writes uses this and never builds a key of its own.
   */
  effectKey: string;
  limits: Readonly<Record<string, unknown>>;
}

export interface ToolDefinition {
  /** Stable name, for example "shop.sales_summary". */
  key: string;
  /**
   * Phase 33A-3b-2: what the tool does, in one plain sentence (1 to 300 characters, one line). It is shown to the model next to the input
   * schema. A tool with no description is never offered to a model (it can still be registered). Written by us, never by a shop.
   */
  description?: string;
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
  /** Phase 33A-2. Runs only through the executor. A registered tool with no `execute` is refused as `no_executor`. */
  execute?: (ctx: ToolContext, input: unknown) => Promise<unknown>;
  /**
   * Phase 33C-2. REQUIRED for a `sensitive` tool, forbidden for any other. Turns the VALIDATED input into the one line a person reads before
   * approving (1 to 500 characters). Written by us, pure (no database, no model), and it only ever sees ids, enum values and numbers: a sensitive
   * tool's input schema may hold nothing else (`proposalInputShapeProblem`). A screen shows names by looking the ids up when it is opened.
   */
  summarize?: (input: unknown) => string;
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
  // Phase 33A-3c-2: no tool may start another agent or hand work over to one until a hand-off exists that asks `checkHandoff` first (runtime/delegation.ts, docs/05 section 7.1f).
  if (/^agent\./.test(tool.key) || /(handoff|hand_off|delegate|spawn)/.test(tool.key))
    fail(
      "a tool that starts or hands over to another agent is not allowed yet (see runtime/delegation.ts)",
    );
  if (!RISK_CLASSES.includes(tool.riskClass)) fail("unknown risk class");
  if (tool.riskClass === "forbidden")
    fail("risk class forbidden cannot be registered (it exists only as a documented denial)");
  if (tool.scope !== "shop" && tool.scope !== "platform") fail("scope must be shop or platform");
  if (!isStrictObject(tool.inputSchema))
    fail("inputSchema must be a strict object (unknown fields rejected)");
  if (!(tool.outputSchema instanceof z.ZodType)) fail("outputSchema is missing");
  if (
    tool.description !== undefined &&
    (tool.description.trim().length < 1 ||
      tool.description.length > 300 ||
      /[\r\n]/.test(tool.description))
  )
    fail("description must be one line of 1 to 300 characters");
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
  // Phase 33C-2: what a proposal may hold and which tools may become one (docs/05 section 7.2).
  if (tool.riskClass === "sensitive") {
    const notProposable = proposableToolProblem(tool);
    if (notProposable) fail(notProposable);
    if (typeof tool.summarize !== "function")
      fail(
        "a sensitive tool needs a summarize function (the backend writes the line a person approves)",
      );
    const shape = proposalInputShapeProblem(tool.inputSchema);
    if (shape)
      fail(`a sensitive tool's input may hold ids, enum values and numbers only: ${shape}`);
  } else if (tool.summarize !== undefined) {
    fail("only a sensitive tool has a summarize function");
  }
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
