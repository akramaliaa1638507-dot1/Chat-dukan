import { proposalItemSchema, proposalListSchema } from "../schemas/ai-proposals.js";
import type { ProposalDecision, ProposalItem, ProposalList } from "../schemas/ai-proposals.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/ai/proposals`;

/** The action proposals of THIS shop (phase 33C-3a routes, screens of phases 87 and 88). Reading needs ai.use; a decision needs ai.approve; the server decides. */
export function listProposals(client: ApiClient, shopId: string): Promise<ProposalList> {
  return client.get(base(shopId), proposalListSchema);
}

/** approve, reject or cancel: a POST with no body at all (the decision is the path, the person is the verified user). */
export function decideProposal(
  client: ApiClient,
  shopId: string,
  proposalId: string,
  decision: ProposalDecision,
): Promise<ProposalItem> {
  return client.post(
    `${base(shopId)}/${encodeURIComponent(proposalId)}/${decision}`,
    {},
    proposalItemSchema,
  );
}
