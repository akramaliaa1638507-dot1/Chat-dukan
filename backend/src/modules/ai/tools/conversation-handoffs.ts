import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 137 (old name 39B, part 8): the ASK FOR A PERSON tool of the merchant assistant (docs/05 section 8.3, bounded write, level 2).
 * `conversation.request_human` marks ONE conversation as waiting for a person and stops the assistant replying in it (status `pending_merchant`, ai mode `human`), and stores the reason (1 to 1000
 * characters) as a note of kind `handoff` that the team reads on the conversation. It sends nothing to the customer, closes nothing, assigns nothing, and can never turn the assistant back on: only a person
 * does that. The model supplies the conversation id and the reason. The grant must carry `max_handoffs_per_day` (set by a person with ai.manage; a missing or bad limit refuses the call); the database
 * function of migration 55 counts the handoffs of the last 24 hours and refuses the one that passes the cap. A conversation that already waits for a person, or the same run repeating the same reason, is
 * not counted again. A closed conversation is refused. A refused call leaves no trace except the tool call record. The worker registers it; a shop grants it in the set-up (level 2, handoffs per day).
 */
export const REQUEST_HUMAN_LIMITS = ["max_handoffs_per_day"] as const;

export interface ConversationHandoffsRepo {
  request(
    q: Queryable,
    i: {
      conversationId: string;
      reason: string;
      maxPerDay: number;
      agentId: string;
      runId: string;
    },
  ): Promise<{ handoffId: string; created: boolean }>;
}

export const pgConversationHandoffsRepo: ConversationHandoffsRepo = {
  async request(q, i) {
    const { rows } = await q.query<{ handoff_id: string; created: boolean }>(
      "select handoff_id, created from private.ai_request_human($1, $2, $3, $4, $5)",
      [i.conversationId, i.reason, i.maxPerDay, i.agentId, i.runId],
    );
    const r = rows[0];
    if (!r) throw new ToolFailure("no_handoff");
    return { handoffId: r.handoff_id, created: r.created };
  },
};

/** The refusals of migration 55 as short reasons a person can read in the call record; anything else is a plain tool error. */
export function handoffFailure(err: unknown): ToolFailure | unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "P0002":
      return new ToolFailure("conversation_not_found");
    case "CD137":
      return new ToolFailure("agent_or_run_not_of_shop");
    case "CD138":
      return new ToolFailure("daily_limit");
    case "CD139":
      return new ToolFailure("conversation_closed");
    case "22023":
      return new ToolFailure("limit_not_set");
    case "23514":
      return new ToolFailure("invalid_reason");
    default:
      return err;
  }
}

const requestIn = z
  .object({ conversation_id: z.string().uuid(), reason: z.string().trim().min(1).max(1000) })
  .strict();
const requestOut = z.object({ handoff_id: z.string(), created: z.boolean() });

export function createConversationHandoffTools(deps: {
  repo: ConversationHandoffsRepo;
}): ToolDefinition[] {
  const { repo } = deps;
  return [
    {
      key: "conversation.request_human",
      scope: "shop",
      riskClass: "bounded_write",
      limits: REQUEST_HUMAN_LIMITS,
      idempotency: "run_and_call_index",
      requiredPermission: "messages.send",
      description:
        "Ask for a person on one conversation: it is marked as needing the team, you stop replying in it, and your reason (up to 1000 characters) is shown to the team. Nothing is sent to the customer.",
      inputSchema: requestIn,
      outputSchema: requestOut,
      execute: async (ctx, input) => {
        const i = requestIn.parse(input);
        const max = ctx.limits["max_handoffs_per_day"];
        if (typeof max !== "number" || !Number.isInteger(max) || max < 1)
          throw new ToolFailure("limit_not_set");
        try {
          const r = await repo.request(ctx.q, {
            conversationId: i.conversation_id,
            reason: i.reason,
            maxPerDay: max,
            agentId: ctx.agentId,
            runId: ctx.runId,
          });
          return { handoff_id: r.handoffId, created: r.created };
        } catch (err) {
          throw handoffFailure(err);
        }
      },
    },
  ];
}

/** Registers the tool. Called once at startup of the worker. */
export function registerConversationHandoffTools(
  registry: ToolRegistry,
  repo: ConversationHandoffsRepo = pgConversationHandoffsRepo,
): void {
  for (const tool of createConversationHandoffTools({ repo })) registry.register(tool);
}
