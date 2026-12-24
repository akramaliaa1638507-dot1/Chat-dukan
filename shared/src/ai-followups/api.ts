import { z } from "zod";

/**
 * Phase 143 (old name 39B part 13): reading the follow-up tasks the merchant assistant set on ONE conversation, and finishing one (docs/05 section 8.3; table of migration 57).
 * The assistant only creates tasks (its tool, phase 141); a person reads them and marks an open task done, once. Nothing here creates, edits, reopens or deletes a task. A title is text written by the model and can
 * echo what a customer wrote, so a screen shows it as plain text only. The shop and the person come from the membership; the inputs are the conversation id and a page size, and a task id in the path to finish it.
 */
export const followupTaskSchema = z.object({
  id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  title: z.string().min(1).max(200),
  due_at: z.string().nullable(),
  status: z.enum(["open", "done"]),
  done_at: z.string().nullable(),
  created_at: z.string(),
});
export type FollowupTask = z.infer<typeof followupTaskSchema>;

export const listFollowupsQuerySchema = z
  .object({
    conversation_id: z.string().uuid(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

/** Open tasks first (soonest due first, tasks without a due time after them), then done tasks (newest first). */
export const listFollowupsResponseSchema = z.object({ tasks: z.array(followupTaskSchema) });
export type ListFollowupsResponse = z.infer<typeof listFollowupsResponseSchema>;

/** Marking done takes no input: the task is in the path, the person is the token. */
export const markFollowupDoneRequestSchema = z.object({}).strict();
export const followupDoneResponseSchema = z.object({ task: followupTaskSchema });
