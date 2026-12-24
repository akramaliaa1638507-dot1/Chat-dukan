import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { enqueueAgentRun } from "../../../jobs/agent-run.js";
import type { Outbox } from "../../../jobs/outbox.js";

/**
 * Phase 33A-3c-1: the ONLY place that creates an agent run: the run row and its `agent.run` event in ONE transaction (docs/05 section 7.1e).
 * Called by code that starts a turn (a message hook, a schedule), never by the loop or a tool: the loop has no way to reach it.
 * The database does the hard rules (insert guard: backend actor, active agent, the run matches its agent, nothing counted; the two unique
 * indexes): `on conflict do nothing` turns both into an answer instead of an error.
 *   created: the row and the event are written. `existing`: this trigger (agent, type, ref) already has a run (a repeated call).
 *   `busy`: the thread already has a RUNNING run; the caller tries again later (one running run per thread).
 */
const UUID = z.string().uuid();
const startInput = z
  .object({
    shopId: UUID,
    agentId: UUID,
    agentKind: z.enum(["customer_chat", "merchant_assistant"]),
    triggerType: z.enum(["customer_message", "merchant_message", "schedule", "event", "manual"]),
    /** Needed for an idempotent start: the same trigger never makes two runs. */
    triggerRef: z.string().min(1).max(100),
    threadKey: z.string().min(1).max(90),
    principalUserId: UUID.nullable(),
  })
  .strict();
export type StartRunInput = z.infer<typeof startInput>;
export type StartRunResult =
  { status: "created"; runId: string } | { status: "existing"; runId: string } | { status: "busy" };

export async function startAgentRun(
  outbox: Pick<Outbox, "enqueue">,
  q: Queryable,
  input: StartRunInput,
): Promise<StartRunResult> {
  const i = startInput.parse(input);
  const ins = await q.query<{ id: string }>(
    `insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref, thread_key, principal_user_id, correlation_id)
     values ($1, 'shop', $2, $3, $4, $5, $6, $7, $5) on conflict do nothing returning id`,
    [i.agentId, i.shopId, i.agentKind, i.triggerType, i.triggerRef, i.threadKey, i.principalUserId],
  );
  const created = ins.rows[0]?.id;
  if (created) {
    await enqueueAgentRun(outbox, q, {
      shopId: i.shopId,
      agentId: i.agentId,
      runId: created,
      threadKey: i.threadKey,
      trigger: i.triggerType,
    });
    return { status: "created", runId: created };
  }
  const old = await q.query<{ id: string }>(
    "select id from public.ai_agent_runs where agent_id = $1 and trigger_type = $2 and trigger_ref = $3",
    [i.agentId, i.triggerType, i.triggerRef],
  );
  return old.rows[0] ? { status: "existing", runId: old.rows[0].id } : { status: "busy" };
}
