import { z } from "zod";
import type { TxRunner } from "../../../db/pool.js";
import type { OutboxHandler } from "../../../jobs/registry.js";
import { toolRegistry } from "../tools/registry.js";
import type { ToolRegistry } from "../tools/registry.js";
import { pgExecPort } from "./exec-repo.js";
import { runApprovedProposal } from "./execute.js";

const payload = z.object({ proposalId: z.string().uuid() });

/**
 * Phase 33C-3b-1: the outbox handler of `ai.proposal_approved`. The shop comes from the leased row (`ctx.shopId`), the proposal id from the event
 * payload, and everything else is read from the proposal itself. It uses its own agent transactions (`inAgentTx`), not `ctx.inTx`, because the
 * tool's effect and the state change must be written as the agent. A repeat of the event does nothing (see `runApprovedProposal`). Only ids are
 * logged.
 */
export function createProposalExecuteHandler(deps: {
  tx: TxRunner;
  disabledScopes: readonly string[];
  registry?: ToolRegistry;
}): OutboxHandler {
  return async (ctx) => {
    const { proposalId } = payload.parse(ctx.event.payload);
    const outcome = await runApprovedProposal(
      {
        registry: deps.registry ?? toolRegistry,
        tx: deps.tx,
        portFor: (q) => pgExecPort(q, deps.disabledScopes),
      },
      { shopId: ctx.shopId, proposalId },
    );
    ctx.logger.info({ proposalId, outcome: outcome.status }, "proposal execution finished");
  };
}
