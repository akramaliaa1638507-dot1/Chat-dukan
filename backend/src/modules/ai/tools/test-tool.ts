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

const sensitiveIn = z
  .object({ product_id: z.uuid(), percent: z.number().int().min(1).max(50) })
  .strict();

/** A valid SENSITIVE tool (33C-2): input is an id and a number only, and it has a `summarize`. */
export function fakeSensitiveTool(over: Partial<ToolDefinition> = {}): ToolDefinition {
  return fakeTool({
    key: "shop.apply_discount",
    riskClass: "sensitive",
    idempotency: "run_and_call_index",
    requiredPermission: "orders.approve",
    inputSchema: sensitiveIn,
    summarize: (i) => {
      const v = i as { product_id: string; percent: number };
      return `Give ${v.percent} percent off product ${v.product_id}`;
    },
    ...over,
  });
}
