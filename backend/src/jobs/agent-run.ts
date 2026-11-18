import { z } from "zod";
import type { Queryable } from "../db/pool.js";
import { AGENT_RUN_EVENT_TYPE } from "./catalog.js";
import type { Outbox, OutboxWriteResult } from "./outbox.js";

export const agentRunInputSchema = z
  .object({
    shopId: z.string().uuid(),
    agentId: z.string().uuid(),
    runId: z.string().uuid(),
    /** The conversation or assistant thread. Two runs with the same thread key never run at the same time. */
    threadKey: z.string().min(1).max(90),
    trigger: z.string().regex(/^[a-z][a-z0-9_.]{0,39}$/),
  })
  .strict();
export type AgentRunInput = z.infer<typeof agentRunInputSchema>;

/**
 * Asks for one AI agent run (docs/05 section 7.1). Called inside the transaction that creates the run record (phase 33A), so a run is
 * asked for if and only if its record committed. Writing the same run twice writes one event. The thread key makes two turns of one
 * conversation wait for each other; the per shop cap of the claim keeps one busy shop from using every worker.
 * Only shop agents run this way. A platform agent has no shop and gets its own path in phase 33D.
 */
export function enqueueAgentRun(
  outbox: Pick<Outbox, "enqueue">,
  q: Queryable,
  input: AgentRunInput,
): Promise<OutboxWriteResult> {
  const i = agentRunInputSchema.parse(input);
  return outbox.enqueue(q, {
    shopId: i.shopId,
    eventType: AGENT_RUN_EVENT_TYPE,
    idempotencyKey: `agent_run:${i.runId}`,
    aggregateType: "agent_run",
    aggregateId: i.runId,
    threadKey: `agent:${i.threadKey}`,
    payload: { agentId: i.agentId, runId: i.runId, trigger: i.trigger },
  });
}
