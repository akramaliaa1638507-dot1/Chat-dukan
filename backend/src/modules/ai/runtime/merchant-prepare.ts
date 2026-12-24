import type { MemoryContextProvider } from "../context/memory-context.js";
import type { ShopContextProvider } from "../context/shop-context.js";
import type { AssistantStore } from "./assistant-store.js";
import type { AssistantMessageRow } from "./assistant-store.js";
import type { AgentRunDeps } from "./handler.js";
import { cutText } from "./render.js";
import type { AgentMessage } from "./types.js";

/**
 * Phase 33B-1: `prepare` of a MERCHANT ASSISTANT run (docs/05 section 7.1g). The run was started for one message of one thread (trigger
 * `merchant_message`, `trigger_ref` = the message id, thread key `assistant:<thread id>`, `principal_user_id` = the person). It gives the loop:
 *   - the principal: a HUMAN with the permissions that person has in this shop right now (read in this transaction, so a permission taken
 *     away since the message was sent is gone). A person who is no longer an active member, or has no `ai.use`, gives null;
 *   - the history: the rules (backend text, role `system`), up to 10 earlier messages of the thread, the person's words (role `user`).
 * Everything that does not fit gives null and the run closes as `blocked`, before any model call: a thread that is not this person's, an
 * archived thread, a thread of another agent, a message that is not a user message of this thread, an empty message.
 * Phase 33B-2: with a `context` provider the history gets ONE more backend line (role `system`) after the rules: the shop context of this person at this
 * moment (docs/05 section 8.2), read in the same transaction. Those facts count for the check of the final answer; nothing else the person or the
 * assistant said does. Without a provider the history is as before (rules, earlier messages, the person's words). A failing read fails the attempt:
 * the run is tried again, and never answers without the context it was meant to have.
 * It only READS. As with the customer chat, no earlier line is a fact: only system and tool lines count for the check of the final answer.
 */
export const MERCHANT_RULES =
  "You are the assistant of one shop and you help one member of its team. Answer briefly, in the language of the member. " +
  "State a number, a price, a quantity, a total or a date only if a tool result in this conversation gave it. " +
  "If you have no tool that fits, or a tool was refused, say what you cannot do and do not guess. " +
  "You cannot change anything in the shop yourself: never say that you did.";

export const MERCHANT_EARLIER_MESSAGES = 10;
export const MERCHANT_EARLIER_CHARS = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const assistantThreadKey = (threadId: string): string => `assistant:${threadId}`;

export function threadIdOf(threadKey: string | null): string | null {
  const m = /^assistant:([0-9a-f-]{36})$/i.exec(threadKey ?? "");
  return m && UUID.test(m[1] as string) ? (m[1] as string) : null;
}

/** Pure: earlier messages (newest first, as the store gives them) as history lines, oldest first. A long message is cut. */
export function earlierAssistantLines(rows: readonly AssistantMessageRow[]): AgentMessage[] {
  return rows
    .slice(0, MERCHANT_EARLIER_MESSAGES)
    .map((m): AgentMessage => ({ role: m.role, text: cutText(m.text, MERCHANT_EARLIER_CHARS) }))
    .reverse();
}

export function createMerchantPrepare(deps: {
  assistant: Pick<AssistantStore, "thread" | "message" | "earlier" | "permissions">;
  context?: Pick<ShopContextProvider, "build">;
  /** Phase 33B-3d: the memory line (role `user`, never a fact). Without it, or with no live item, the history has none. */ memory?: Pick<
    MemoryContextProvider,
    "build"
  >;
}): AgentRunDeps["prepare"] {
  return async (ctx, run) => {
    const threadId = threadIdOf(run.threadKey);
    const messageId = run.triggerRef;
    const userId = run.principalUserId;
    if (
      run.agentKind !== "merchant_assistant" ||
      run.triggerType !== "merchant_message" ||
      threadId === null ||
      messageId === null ||
      !UUID.test(messageId) ||
      userId === null
    )
      return null;
    return ctx.inTx(async (q) => {
      const thread = await deps.assistant.thread(q, run.shopId, threadId);
      if (
        !thread ||
        thread.status !== "open" ||
        thread.agentId !== run.agentId ||
        thread.userId !== userId
      )
        return null;
      const m = await deps.assistant.message(q, run.shopId, messageId);
      if (!m || m.threadId !== threadId || m.role !== "user") return null;
      const text = m.text.trim();
      if (text === "") return null;
      const permissions = await deps.assistant.permissions(q, run.shopId, userId);
      if (permissions === null || !permissions.includes("ai.use")) return null;
      const earlier = await deps.assistant.earlier(
        q,
        run.shopId,
        threadId,
        m.seq,
        MERCHANT_EARLIER_MESSAGES,
      );
      const context: AgentMessage[] = deps.context
        ? [{ role: "system", text: await deps.context.build(q, run.shopId, permissions) }]
        : [];
      const note = deps.memory ? await deps.memory.build(q, run.shopId) : null;
      const memory: AgentMessage[] = note === null ? [] : [{ role: "user", text: note }];
      const history: AgentMessage[] = [
        { role: "system", text: MERCHANT_RULES },
        ...context,
        ...memory,
        ...earlierAssistantLines(earlier),
        { role: "user", text },
      ];
      return { principal: { kind: "human" as const, permissions }, history };
    });
  };
}
