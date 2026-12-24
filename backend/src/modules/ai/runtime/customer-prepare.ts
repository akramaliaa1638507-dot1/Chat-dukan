import type { ConversationsRepo, MessageRow } from "../../conversations/repo.js";
import type { TurnReads } from "../pipeline/handler.js";
import type { AgentRunDeps } from "./handler.js";
import { conversationIdOf } from "./gateway-model.js";
import { cutText } from "./render.js";
import type { AgentMessage } from "./types.js";

/**
 * Phase 33A-3c-1: `prepare` of a customer chat run (docs/05 section 7.1e): what the model starts from. Only a run of a `customer_chat` agent
 * triggered by a `customer_message` whose `trigger_ref` is the message id and whose thread key is `conversation:<uuid>`. Anything else, a
 * message that is gone, not inbound, not from the customer, not plain text, or a conversation whose AI is no longer `on` (a person took
 * over) gives null: the run closes as `blocked` before any model call. Media messages are NOT handled here (the pipeline of 28B, 31B and 32B
 * keeps them). The principal is the customer: only the agent's own grants apply, never a person's permissions.
 * The history is the rules (backend text, role `system`), then the earlier messages of the conversation (phase 33A-3c-2, see
 * `earlierLines`), then the customer's words of this run (role `user`, untrusted).
 */
export const CUSTOMER_RULES =
  "You are the customer chat assistant of one shop. Answer the customer in their own language, briefly and politely. " +
  "State a price, a quantity, a stock level, a total or a payment method only if a tool result in this conversation gave it. " +
  "If you have no tool that fits, or a tool was refused, do not guess: tell the customer that the shop will reply shortly. " +
  "Never promise an approval, a discount, a refund or a delivery date.";

/** How many earlier messages go into the history, and how long each may be. A small, fixed window keeps the cost of every step bounded. */
export const EARLIER_MESSAGES = 10;
export const EARLIER_CHARS = 500;

/**
 * Pure: the earlier messages of a conversation as history lines, oldest first. `rows` come newest first, as `listMessages` returns them.
 * Who wrote a line decides its role, and no earlier line is ever a FACT for the check of the final answer (only `system` and `tool` lines are):
 *   the customer: role `user` (untrusted words); the AI: role `assistant` (its own earlier answers); a person of the shop: role `assistant` with
 *   the label `(shop staff)`; system messages and outbound messages that failed to send are left out (the customer never saw them).
 * A message with no text is shown as a marker such as `[image]`: the picture or the voice note itself is never put into the history here.
 * So a price an earlier reply gave is not a fact for a later one: a new answer needs a new tool result.
 */
export function earlierLines(rows: readonly MessageRow[]): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const m of rows) {
    if (out.length >= EARLIER_MESSAGES) break;
    if (m.sender_type === "system") continue;
    if (m.direction === "out" && m.delivery_status === "failed") continue;
    const raw = (m.text ?? "").trim();
    const body =
      raw !== ""
        ? cutText(raw, EARLIER_CHARS)
        : m.content_type !== "text"
          ? `[${m.content_type}]`
          : "";
    if (body === "") continue;
    if (m.sender_type === "customer") out.push({ role: "user", text: body });
    else
      out.push({
        role: "assistant",
        text: m.sender_type === "merchant" ? `(shop staff) ${body}` : body,
      });
  }
  return out.reverse();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createCustomerPrepare(deps: {
  reads: TurnReads;
  conversations: Pick<ConversationsRepo, "get" | "listMessages">;
}): AgentRunDeps["prepare"] {
  return async (ctx, run) => {
    const conversationId = conversationIdOf(run.threadKey);
    const messageId = run.triggerRef;
    if (
      run.agentKind !== "customer_chat" ||
      run.triggerType !== "customer_message" ||
      conversationId === null ||
      messageId === null ||
      !UUID.test(messageId)
    )
      return null;
    return ctx.inTx(async (q) => {
      const m = await deps.reads.readInbound(q, run.shopId, messageId);
      if (
        !m ||
        m.direction !== "in" ||
        m.sender_type !== "customer" ||
        m.conversation_id !== conversationId ||
        m.content_type !== "text"
      )
        return null;
      const text = (m.text ?? "").trim();
      if (text === "") return null;
      const conv = await deps.conversations.get(q, run.shopId, conversationId);
      if (!conv || conv.ai_mode !== "on") return null;
      // Messages older than this one. A message that is not found in the conversation is "bad_cursor": fail closed.
      const earlier = await deps.conversations.listMessages(
        q,
        run.shopId,
        conversationId,
        messageId,
        EARLIER_MESSAGES + 1,
      );
      if (earlier === "bad_cursor") return null;
      const history: AgentMessage[] = [
        { role: "system", text: CUSTOMER_RULES },
        ...earlierLines(earlier),
        { role: "user", text },
      ];
      return { principal: { kind: "customer" as const }, history };
    });
  };
}
