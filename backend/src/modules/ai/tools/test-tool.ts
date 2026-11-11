import { z } from "zod";
import type { ToolDefinition } from "./registry.js";

const strict = z.object({ days: z.number().optional() }).strict();
const out = z.object({ total: z.number() });

/** A valid tool definition for tests; override fields to break one rule at a time. */
export function fakeTool(over: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    key: "shop.sales_summary",
    scope: "shop",
    riskClass: "read",
    inputSchema: strict,
    outputSchema: out,
    requiredPermission: "orders.read",
    limits: [],
    idempotency: "none_read_only",
    ...over,
  };
}
