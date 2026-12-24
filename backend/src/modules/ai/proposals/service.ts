import type { ToolDefinition } from "../tools/registry.js";
import {
  MAX_OPEN_PROPOSALS_PER_SHOP,
  MAX_PROPOSAL_EVIDENCE,
  PROPOSAL_TTL_HOURS,
  buildProposalSummary,
  proposableToolProblem,
  proposalInputValueProblem,
} from "./rules.js";

/**
 * Phase 33C-2: creating an action proposal (docs/05 section 7.2 rule 1). Called by the tool executor INSIDE the transaction of the tool call
 * (actor `ai`, shop of the run), when `evaluateToolAccess` said `propose`. It never runs the tool, never decides, never reads a message.
 * What is stored comes from three places only: the VALIDATED input (ids, enum values, numbers: `proposalInputValueProblem`), the summary written
 * by the tool's own `summarize` from that input, and the ids of this run's executed read calls as evidence. No model text goes in.
 * Refusals are plain codes the model can be told: the call is then recorded as `refused` and nothing is created.
 */

export type ProposalRefusal =
  "not_proposable" | "input_not_allowed" | "summary_invalid" | "proposal_exists" | "proposals_full";

export type ProposeResult =
  { ok: true; proposalId: string } | { ok: false; reason: ProposalRefusal };

export interface NewProposalRow {
  shopId: string;
  agentId: string;
  runId: string;
  toolKey: string;
  input: Record<string, unknown>;
  summary: string;
  evidence: string[];
  ttlHours: number;
}

/** The database side, on the one transaction of the call. The pg version is in repo.ts. */
export interface ProposalPort {
  /** Serializes proposal creation inside one shop for the rest of the transaction (so the cap and the duplicate check hold under concurrency). */
  lockShop(shopId: string): Promise<void>;
  /** Proposals of this shop that wait for a person and have not expired. */
  countOpen(shopId: string): Promise<number>;
  /** True when a waiting, not expired proposal of this shop has the same tool key and the same input. */
  hasOpenTwin(shopId: string, toolKey: string, input: Record<string, unknown>): Promise<boolean>;
  /** Ids of the executed `read` tool calls of this run, oldest first, at most `limit`. */
  evidenceIds(runId: string, limit: number): Promise<string[]>;
  insert(row: NewProposalRow): Promise<string>;
}

export async function createProposal(
  port: ProposalPort,
  call: {
    shopId: string;
    agentId: string;
    runId: string;
    tool: Pick<ToolDefinition, "key" | "scope" | "requiredPermission" | "summarize">;
    input: unknown;
  },
): Promise<ProposeResult> {
  // Pure checks first: nothing is read from the database for a call that can never be a proposal.
  if (proposableToolProblem(call.tool) !== null) return { ok: false, reason: "not_proposable" };
  if (proposalInputValueProblem(call.input) !== null)
    return { ok: false, reason: "input_not_allowed" };
  const input = call.input as Record<string, unknown>;
  const summary = buildProposalSummary(call.tool, input);
  if (summary === null) return { ok: false, reason: "summary_invalid" };

  await port.lockShop(call.shopId);
  if (await port.hasOpenTwin(call.shopId, call.tool.key, input))
    return { ok: false, reason: "proposal_exists" };
  if ((await port.countOpen(call.shopId)) >= MAX_OPEN_PROPOSALS_PER_SHOP)
    return { ok: false, reason: "proposals_full" };

  const evidence = await port.evidenceIds(call.runId, MAX_PROPOSAL_EVIDENCE);
  const proposalId = await port.insert({
    shopId: call.shopId,
    agentId: call.agentId,
    runId: call.runId,
    toolKey: call.tool.key,
    input,
    summary,
    evidence: evidence.slice(0, MAX_PROPOSAL_EVIDENCE),
    ttlHours: PROPOSAL_TTL_HOURS,
  });
  return { ok: true, proposalId };
}
