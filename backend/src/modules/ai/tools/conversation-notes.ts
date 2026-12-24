import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 134 (old name 39B, part 5): the INTERNAL NOTE tool of the merchant assistant (docs/05 section 8.3, bounded write, level 2).
 * `conversation.note_add` leaves a short text on ONE conversation for the shop's people. It is never sent to the customer and changes nothing else: no status, no AI mode, no message.
 * The model supplies the conversation id and the text (1 to 1000 characters). The grant must carry `max_notes_per_day` (set by a person with ai.manage; a missing or bad limit refuses the call);
 * the database function of migration 54 counts the notes of the last 24 hours and refuses the one that passes the cap, so a retried or double fired run cannot pass it. The same run writing the
 * same text on the same conversation is one note. A refused call leaves no trace except the tool call record.
 * Phase 135: a shop can grant it (catalog of the set-up, count limit `max_notes_per_day`, level 2); both set-up screens have the count box. The worker registers it.
 */
export const NOTE_ADD_LIMITS = ["max_notes_per_day"] as const;

export interface ConversationNotesRepo {
  add(
    q: Queryable,
    i: { conversationId: string; text: string; maxPerDay: number; agentId: string; runId: string },
  ): Promise<{ noteId: string; created: boolean }>;
}

export const pgConversationNotesRepo: ConversationNotesRepo = {
  async add(q, i) {
    const { rows } = await q.query<{ note_id: string; created: boolean }>(
      "select note_id, created from private.ai_add_note($1, $2, $3, $4, $5)",
      [i.conversationId, i.text, i.maxPerDay, i.agentId, i.runId],
    );
    const r = rows[0];
    if (!r) throw new ToolFailure("no_note");
    return { noteId: r.note_id, created: r.created };
  },
};

/** The refusals of migration 54 as short reasons a person can read in the call record; anything else is a plain tool error. */
export function noteFailure(err: unknown): ToolFailure | unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "P0002":
      return new ToolFailure("conversation_not_found");
    case "CD137":
      return new ToolFailure("agent_or_run_not_of_shop");
    case "CD138":
      return new ToolFailure("daily_limit");
    case "22023":
      return new ToolFailure("limit_not_set");
    case "23514":
      return new ToolFailure("invalid_note");
    default:
      return err;
  }
}

const noteIn = z
  .object({ conversation_id: z.string().uuid(), text: z.string().trim().min(1).max(1000) })
  .strict();
const noteOut = z.object({ note_id: z.string(), created: z.boolean() });

export function createConversationNoteTools(deps: {
  repo: ConversationNotesRepo;
}): ToolDefinition[] {
  const { repo } = deps;
  return [
    {
      key: "conversation.note_add",
      scope: "shop",
      riskClass: "bounded_write",
      limits: NOTE_ADD_LIMITS,
      idempotency: "run_and_call_index",
      requiredPermission: "conversations.read",
      description:
        "Leave a short internal note (up to 1000 characters) on one conversation for the shop's people. It is never sent to the customer and changes nothing else.",
      inputSchema: noteIn,
      outputSchema: noteOut,
      execute: async (ctx, input) => {
        const i = noteIn.parse(input);
        const max = ctx.limits["max_notes_per_day"];
        if (typeof max !== "number" || !Number.isInteger(max) || max < 1)
          throw new ToolFailure("limit_not_set");
        try {
          const r = await repo.add(ctx.q, {
            conversationId: i.conversation_id,
            text: i.text,
            maxPerDay: max,
            agentId: ctx.agentId,
            runId: ctx.runId,
          });
          return { note_id: r.noteId, created: r.created };
        } catch (err) {
          throw noteFailure(err);
        }
      },
    },
  ];
}

/** Registers the tool. Called once at startup of the worker. */
export function registerConversationNoteTools(
  registry: ToolRegistry,
  repo: ConversationNotesRepo = pgConversationNotesRepo,
): void {
  for (const tool of createConversationNoteTools({ repo })) registry.register(tool);
}
