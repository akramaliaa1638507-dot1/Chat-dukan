import type { OutboxEventInput } from "../../../jobs/outbox.js";

/**
 * Phase 33C-3b-1: the outbox event that asks for the execution of one APPROVED proposal. Ids only. Written by the API in the SAME transaction
 * as the approval, so the event exists if and only if the approval does. One key per proposal (a repeated write is one event), and one thread
 * key per proposal, so two deliveries never run at the same time.
 */
export const PROPOSAL_APPROVED_EVENT = "ai.proposal_approved";

export function proposalApprovedEvent(shopId: string, proposalId: string): OutboxEventInput {
  return {
    shopId,
    eventType: PROPOSAL_APPROVED_EVENT,
    idempotencyKey: `${PROPOSAL_APPROVED_EVENT}:${proposalId}`,
    aggregateType: "ai_action_proposal",
    aggregateId: proposalId,
    threadKey: `proposal:${proposalId}`,
    payload: { proposalId },
  };
}
