import type { Queryable } from "../../../db/pool.js";
import type { AssistantStore } from "./assistant-store.js";
import type { AgentRunDeps } from "./handler.js";
import { threadIdOf } from "./merchant-prepare.js";

/**
 * Phase 33B-1: `onFinished` of a merchant assistant run (docs/05 section 7.1g). Runs in the SAME transaction as the closing update of the run.
 *   a succeeded run with a checked final text: that text is stored as the next `assistant` message of the thread;
 *   any other end (a bound, a stop, a failure, an unsafe text): a SAFE FIXED text is stored instead, in Urdu when the person wrote in Urdu script.
 * Does nothing when the run is not a merchant assistant run of a thread message, when the thread is gone, archived or not the run's, or when this
 * run already stored its answer (a repeated finish is harmless; the database also allows one answer per run). It can only write one message: it
 * has no way to start a run, change the shop or send anything to a customer.
 */
const URDU_SCRIPT = /[\u0600-\u06FF]/;
const MAX_ANSWER = 3990;

export const MERCHANT_FAILED_TEXT = {
  en: "I could not finish this request. Please try again, or ask in a different way.",
  ur_script:
    "میں یہ درخواست مکمل نہیں کر سکا۔ براہ کرم دوبارہ کوشش کریں یا کسی اور طریقے سے پوچھیں۔",
} as const;

export function createMerchantFinisher(deps: {
  assistant: Pick<AssistantStore, "thread" | "message" | "answered" | "append">;
}): NonNullable<AgentRunDeps["onFinished"]> {
  return async (q: Queryable, run, result) => {
    const threadId = threadIdOf(run.threadKey);
    const messageId = run.triggerRef;
    if (
      run.agentKind !== "merchant_assistant" ||
      run.triggerType !== "merchant_message" ||
      threadId === null ||
      messageId === null
    )
      return;
    const thread = await deps.assistant.thread(q, run.shopId, threadId);
    if (!thread || thread.status !== "open" || thread.agentId !== run.agentId) return;
    const m = await deps.assistant.message(q, run.shopId, messageId);
    if (!m || m.threadId !== threadId || m.role !== "user") return;
    if (await deps.assistant.answered(q, run.shopId, threadId, run.id)) return;
    const ok = result.status === "succeeded" && result.final !== null && result.final.trim() !== "";
    const text = ok
      ? (result.final as string).trim().slice(0, MAX_ANSWER)
      : MERCHANT_FAILED_TEXT[URDU_SCRIPT.test(m.text) ? "ur_script" : "en"];
    await deps.assistant.append(q, run.shopId, { threadId, runId: run.id, text });
  };
}
