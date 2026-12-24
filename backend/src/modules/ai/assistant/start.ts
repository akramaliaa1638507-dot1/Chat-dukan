import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { PermanentJobError, RetryLaterError } from "../../../jobs/errors.js";
import type { OutboxHandler } from "../../../jobs/registry.js";
import type { AssistantStore } from "../runtime/assistant-store.js";
import { assistantThreadKey } from "../runtime/merchant-prepare.js";
import { startAgentRun } from "../runtime/start-run.js";

/**
 * Phase 33B-2: the job `ai.assistant_message`. It turns ONE stored user message of an assistant thread into ONE agent run (docs/05 section 7.1h).
 * It calls no AI itself: it only creates the run row and the `agent.run` event through `startAgentRun`, in one transaction of the shop. Order:
 *   1. the payload must be two ids (else permanent failure: a bug, not a state of the world);
 *   2. a thread or message that is gone, an archived thread, a message that is not a user message of this thread: nothing to answer, the job
 *      ends quietly (the person deleted or archived the thread after sending);
 *   3. an agent that is not `active` now: permanent failure, so it shows in the dead letter list and no run is created (the API already
 *      refuses a send in that state; this is the race where it was paused in between);
 *   4. `startAgentRun` with the principal = the OWNER OF THE THREAD (read from the thread, never from the event), trigger `merchant_message`,
 *      trigger ref = the message id, thread key `assistant:<thread id>`. The same message never makes two runs.
 *   5. `busy` (the previous message of the thread still has a RUNNING run): try again later, so two messages of one thread are answered one
 *      after the other. This is NOT an error of the message.
 * The permissions of the person are not read here: `prepare` reads them again when the run starts to work, so what counts is the moment of the
 * run, not the moment of the message.
 */
/** A busy thread is waited for with the normal backoff: 15, 30, 60 then 120 seconds, 10 attempts, about 14 minutes (a run is cut at 60 seconds, a few messages may queue). */
export const ASSISTANT_START_RETRY = { maxAttempts: 10, baseSeconds: 15, capSeconds: 120 } as const;

const payloadSchema = z.object({ threadId: z.string().uuid(), messageId: z.string().uuid() });

export interface AssistantStartReads {
  /** True when the agent exists in this shop and is `active`. */
  agentActive(q: Queryable, shopId: string, agentId: string): Promise<boolean>;
}

export const pgAssistantStartReads: AssistantStartReads = {
  async agentActive(q, shopId, agentId) {
    const { rows } = await q.query<{ status: string }>(
      `select status from public.ai_agents where id = $1 and shop_id = $2 and kind = 'merchant_assistant'`,
      [agentId, shopId],
    );
    return rows[0]?.status === "active";
  },
};

export function createAssistantStartHandler(deps: {
  assistant: Pick<AssistantStore, "thread" | "message">;
  reads: AssistantStartReads;
  start?: typeof startAgentRun;
}): OutboxHandler {
  const start = deps.start ?? startAgentRun;
  return async (ctx) => {
    const p = payloadSchema.safeParse(ctx.event.payload);
    if (!p.success) throw new PermanentJobError("ai.assistant_message event without valid ids");
    const { threadId, messageId } = p.data;
    const outcome = await ctx.inTx(async (q) => {
      const thread = await deps.assistant.thread(q, ctx.shopId, threadId);
      if (!thread || thread.status !== "open") return "gone" as const;
      const m = await deps.assistant.message(q, ctx.shopId, messageId);
      if (!m || m.threadId !== threadId || m.role !== "user") return "gone" as const;
      if (!(await deps.reads.agentActive(q, ctx.shopId, thread.agentId)))
        return "inactive" as const;
      const r = await start(ctx.outbox, q, {
        shopId: ctx.shopId,
        agentId: thread.agentId,
        agentKind: "merchant_assistant",
        triggerType: "merchant_message",
        triggerRef: messageId,
        threadKey: assistantThreadKey(threadId),
        principalUserId: thread.userId,
      });
      return r.status === "busy" ? ("busy" as const) : ("started" as const);
    });
    if (outcome === "inactive") throw new PermanentJobError("the merchant assistant is not active");
    if (outcome === "busy") throw new RetryLaterError("the thread still has a running run");
  };
}
