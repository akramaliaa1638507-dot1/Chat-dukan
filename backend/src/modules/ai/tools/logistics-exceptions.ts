import { z } from "zod";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 180a: the two tools of the Logistics Exception Agent (docs/05 section 25 item 7, level 1).
 * Nothing is sent, booked or changed on a delivery. The advice is codes only; a screen (phase 181) writes the words.
 * The database (migration 69) checks the shop, agent, run and exception.
 */
const ACTIONS = ["ask_customer_address", "contact_courier", "retry_delivery", "return_to_shop", "wait", "escalate_to_person"] as const;
const ASK_FOR = ["house_street", "city", "landmark", "phone_confirm"] as const;

const contextIn = z.object({ exception_id: z.string().uuid() }).strict();
const contextOut = z.object({
  kind: z.string(), detected_at: z.string(), delivery_status: z.string(), method: z.string(),
  failure_reason: z.string().nullable(), failed_times: z.number().int().min(0), courier_statuses_newest_first: z.array(z.string()),
});
const adviseIn = z.object({
  exception_id: z.string().uuid(),
  action: z.enum(ACTIONS),
  ask_for: z.array(z.enum(ASK_FOR)).max(ASK_FOR.length).default([]),
}).strict();
const adviseOut = z.object({ advice_id: z.string(), created: z.boolean() });

export function logisticsFailure(err: unknown): unknown {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "CD137": return new ToolFailure("agent_or_run_not_of_shop");
    case "CD170": return new ToolFailure("exception_not_open");
    case "CD171":
    case "23514": return new ToolFailure("invalid_advice");
    default: return err;
  }
}

export function createLogisticsExceptionTools(): ToolDefinition[] {
  return [
    {
      key: "logistics.exception_context", scope: "shop", riskClass: "read", limits: [], idempotency: "none_read_only", requiredPermission: "delivery.assign",
      description: "Facts about one open delivery problem: its kind, delivery status, failure reason, failed tries and courier status codes.",
      inputSchema: contextIn, outputSchema: contextOut,
      execute: async (ctx, input) => {
        const i = contextIn.parse(input);
        try {
          const { rows } = await ctx.q.query<{ kind: string; detected_at: Date | string; delivery_status: string; method: string; failure_reason: string | null; failed_times: number; courier_statuses: string[] }>(
            "select kind, detected_at, delivery_status, method, failure_reason, failed_times, courier_statuses from private.ai_exception_context($1)",
            [i.exception_id],
          );
          const r = rows[0];
          if (!r) throw new ToolFailure("exception_not_open");
          return {
            kind: r.kind, detected_at: new Date(r.detected_at).toISOString(), delivery_status: r.delivery_status, method: r.method,
            failure_reason: r.failure_reason, failed_times: r.failed_times, courier_statuses_newest_first: r.courier_statuses,
          };
        } catch (err) {
          throw logisticsFailure(err);
        }
      },
    },
    {
      key: "logistics.exception_advise", scope: "shop", riskClass: "draft", limits: [], idempotency: "run_and_call_index", requiredPermission: "delivery.assign",
      description: "Record one recommended action for an open delivery problem. ask_for is only for ask_customer_address. Nothing is sent or changed.",
      inputSchema: adviseIn, outputSchema: adviseOut,
      execute: async (ctx, input) => {
        const i = adviseIn.parse(input);
        if ((i.action === "ask_customer_address") !== (i.ask_for.length > 0)) throw new ToolFailure("invalid_advice");
        try {
          const { rows } = await ctx.q.query<{ advice_id: string; created: boolean }>(
            "select advice_id, created from private.ai_advise_exception($1, $2, $3, $4, $5)",
            [i.exception_id, i.action, [...new Set(i.ask_for)], ctx.agentId, ctx.runId],
          );
          const r = rows[0];
          if (!r) throw new ToolFailure("invalid_advice");
          return { advice_id: r.advice_id, created: r.created };
        } catch (err) {
          throw logisticsFailure(err);
        }
      },
    },
  ];
}

export function registerLogisticsExceptionTools(registry: ToolRegistry): void {
  for (const tool of createLogisticsExceptionTools()) registry.register(tool);
}
