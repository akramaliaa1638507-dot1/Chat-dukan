import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 141 (old name 39B, part 11): the FOLLOW-UP TASK tool of the merchant assistant (docs/05 section 8.3, bounded write, level 2).
 * `followup.create` sets a short to-do (a title of 1 to 200 characters and, optionally, a due time from now to a year ahead) for the shop's people on ONE conversation. It is never sent to the customer and changes nothing
 * else. The model supplies the conversation id, the title and the optional due time; it can only CREATE: finishing, changing or deleting a task is for a person. The grant must carry `max_followups_per_day`
 * (set by a person with ai.manage; a missing or bad limit refuses the call); the database function of migration 57 counts the tasks of the last 24 hours, refuses the one that passes the cap, and refuses a
 * 21st open task on one conversation. The same run setting the same title on the same conversation is one task. A refused call leaves no trace except the tool call record.
 * Phase 142: a shop can grant it (catalog of the set-up, daily limit `max_followups_per_day`, level 2); both set-up screens have the box. Nobody can read or finish the tasks until phase 143. The worker registers it.
 */
export const FOLLOWUP_LIMITS = ["max_followups_per_day"] as const;

export interface FollowupTasksRepo {
  create(
    q: Queryable,
    i: {
      conversationId: string;
      title: string;
      dueAt: string | null;
      maxPerDay: number;
      agentId: string;
      runId: string;
    },
  ): Promise<{ taskId: string; created: boolean }>;
}

export const pgFollowupTasksRepo: FollowupTasksRepo = {
  async create(q, i) {
    const { rows } = await q.query<{ task_id: string; created: boolean }>(
      "select task_id, created from private.ai_create_followup($1, $2, $3, $4, $5, $6)",
      [i.conversationId, i.title, i.dueAt, i.maxPerDay, i.agentId, i.runId],
    );
    const r = rows[0];
    if (!r) throw new ToolFailure("no_task");
    return { taskId: r.task_id, created: r.created };
  },
};

/** The refusals of migration 57 as short reasons a person can read in the call record; anything else is a plain tool error. */
export function followupFailure(err: unknown): ToolFailure | unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "P0002":
      return new ToolFailure("conversation_not_found");
    case "CD137":
      return new ToolFailure("agent_or_run_not_of_shop");
    case "CD138":
      return new ToolFailure("daily_limit");
    case "CD143":
      return new ToolFailure("too_many_open_on_conversation");
    case "22023":
      return new ToolFailure("limit_or_due_invalid");
    case "23514":
      return new ToolFailure("invalid_title");
    default:
      return err;
  }
}

const createIn = z
  .object({
    conversation_id: z.string().uuid(),
    title: z.string().trim().min(1).max(200),
    due_at: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
const createOut = z.object({ task_id: z.string(), created: z.boolean() });

export function createFollowupTools(deps: { repo: FollowupTasksRepo }): ToolDefinition[] {
  const { repo } = deps;
  return [
    {
      key: "followup.create",
      scope: "shop",
      riskClass: "bounded_write",
      limits: FOLLOWUP_LIMITS,
      idempotency: "run_and_call_index",
      requiredPermission: "conversations.read",
      description:
        "Set a follow-up task for the shop's team on one conversation: a short title (up to 200 characters) and, if useful, a due time (ISO date and time, from now to a year ahead). The customer never sees it. You can only create tasks; the team finishes them.",
      inputSchema: createIn,
      outputSchema: createOut,
      execute: async (ctx, input) => {
        const i = createIn.parse(input);
        const max = ctx.limits["max_followups_per_day"];
        if (typeof max !== "number" || !Number.isInteger(max) || max < 1)
          throw new ToolFailure("limit_not_set");
        try {
          const r = await repo.create(ctx.q, {
            conversationId: i.conversation_id,
            title: i.title,
            dueAt: i.due_at ?? null,
            maxPerDay: max,
            agentId: ctx.agentId,
            runId: ctx.runId,
          });
          return { task_id: r.taskId, created: r.created };
        } catch (err) {
          throw followupFailure(err);
        }
      },
    },
  ];
}

/** Registers the tool. Called once at startup of the worker. */
export function registerFollowupTools(
  registry: ToolRegistry,
  repo: FollowupTasksRepo = pgFollowupTasksRepo,
): void {
  for (const tool of createFollowupTools({ repo })) registry.register(tool);
}
