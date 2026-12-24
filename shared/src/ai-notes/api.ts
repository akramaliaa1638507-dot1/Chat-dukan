import { z } from "zod";

/**
 * Phase 136 (old name 39B part 7): reading the internal notes of the merchant assistant on ONE conversation (docs/05 section 8.3; table of migration 54).
 * Read only: no contract here creates, changes or deletes a note (the assistant writes them through its tool; nothing else does). A note is text written by the model and can echo what a
 * customer wrote, so a screen shows it as plain text only. The shop and the person come from the membership; the only input is the conversation id and a page size.
 */
export const aiNoteSchema = z.object({
  id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  /** `handoff`: the reason the assistant gave when it asked for a person (phase 137). */
  kind: z.enum(["note", "handoff"]),
  text: z.string().min(1).max(1000),
  created_at: z.string(),
});
export type AiNote = z.infer<typeof aiNoteSchema>;

export const listAiNotesQuerySchema = z
  .object({
    conversation_id: z.string().uuid(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

/** Newest first. */
export const listAiNotesResponseSchema = z.object({ notes: z.array(aiNoteSchema) });
export type ListAiNotesResponse = z.infer<typeof listAiNotesResponseSchema>;
