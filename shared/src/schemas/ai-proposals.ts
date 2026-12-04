import { z } from "zod";

/**
 * Action proposals of the AI (phase 33C-3a): `/v1/shops/:shopId/ai/proposals`. Reading needs `ai.use`; approving, rejecting and cancelling need
 * `ai.approve` (and, to approve, the permission the tool itself needs). The shop and the person come from the verified membership, never from a
 * body. A decision has no body at all. A proposal holds ids, enum values and numbers only (33C-2): a screen looks names up by id.
 */
export const PROPOSAL_STATUSES = ["proposed", "approved", "rejected", "expired", "executing", "executed", "failed", "cancelled"] as const;
export const proposalStatusSchema = z.enum(PROPOSAL_STATUSES);
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;

export const proposalItemSchema = z.object({
  id: z.string().uuid(),
  tool_key: z.string(),
  /** One line written by the backend from the validated input (33C-2). */
  summary: z.string(),
  status: proposalStatusSchema,
  /** Why it failed, a short code, only for `failed`. */
  status_reason: z.string().nullable(),
  /** The input the person approves: ids, enum values and numbers only. */
  input: z.record(z.string(), z.unknown()),
  agent_id: z.string().uuid(),
  run_id: z.string().uuid(),
  evidence_count: z.number().int().min(0),
  decided_by: z.string().uuid().nullable(),
  decided_at: z.string().nullable(),
  executed_at: z.string().nullable(),
  created_at: z.string(),
  expires_at: z.string(),
  /** True while still `proposed` but past its time: it can no longer be decided. */
  expired: z.boolean(),
});
export type ProposalItem = z.infer<typeof proposalItemSchema>;

export const proposalListSchema = z.object({ items: z.array(proposalItemSchema) });
export type ProposalList = z.infer<typeof proposalListSchema>;

export const proposalListQuerySchema = z.object({ status: proposalStatusSchema.optional() }).strict();
export type ProposalListQuery = z.infer<typeof proposalListQuerySchema>;

export const PROPOSAL_DECISIONS = ["approve", "reject", "cancel"] as const;
export type ProposalDecision = (typeof PROPOSAL_DECISIONS)[number];
/** A decision carries nothing: strict and empty. */
export const decideProposalRequestSchema = z.object({}).strict();
