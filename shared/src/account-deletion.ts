import { z } from "zod";

/**
 * Phase 160: the shape of the account deletion API (`/v1/me/delete`, docs/13). Snake case on the wire. Requests are strict: an unknown key
 * (for example a user id) is a 422, never ignored. The person is always the verified caller; no user id of the CALLER is ever sent.
 * `new_owner_user_id` is the id of ANOTHER member who takes over a shop; the database checks that he is an active member of that shop.
 */
export const ACCOUNT_DELETION_CONFIRM_WORD = "DELETE";

const shopChoiceSchema = z.discriminatedUnion("choice", [
  z.object({ shop_id: z.string().uuid(), choice: z.literal("close") }).strict(),
  z
    .object({
      shop_id: z.string().uuid(),
      choice: z.literal("transfer"),
      new_owner_user_id: z.string().uuid(),
    })
    .strict(),
]);
export type AccountDeletionShopChoice = z.infer<typeof shopChoiceSchema>;

export const accountDeletionRequestSchema = z
  .object({
    choices: z.array(shopChoiceSchema).max(200),
    confirm: z.literal(ACCOUNT_DELETION_CONFIRM_WORD, { error: "type DELETE to confirm" }),
  })
  .strict();
export type AccountDeletionRequest = z.infer<typeof accountDeletionRequestSchema>;

const pendingSchema = z
  .object({
    id: z.string().uuid(),
    status: z.literal("pending"),
    requested_at: z.string(),
    due_at: z.string(),
  })
  .strict();
export const accountDeletionCurrentSchema = z
  .object({ request: pendingSchema.nullable() })
  .strict();

export const accountDeletionShopsSchema = z
  .object({
    shops: z.array(
      z
        .object({
          shop_id: z.string().uuid(),
          shop_name: z.string(),
          candidates: z.array(
            z.object({ user_id: z.string().uuid(), display_name: z.string().nullable() }).strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

export const accountDeletionRequestedSchema = z
  .object({ id: z.string().uuid(), due_at: z.string() })
  .strict();
export const accountDeletionCancelledSchema = z.object({ cancelled: z.literal(true) }).strict();
