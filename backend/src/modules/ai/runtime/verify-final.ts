import { CONTROL, LINK, PAYMENT_LATIN, PAYMENT_URDU, numbersIn } from "../reply/verify.js";
import { MAX_STEP_TEXT_CHARS } from "./agent-step.js";
import type { AgentMessage } from "./types.js";

/**
 * Phase 33A-3c-1: our own check of an agent's FINAL answer before it can reach a customer (docs/05 section 7.1e). PURE. Same idea as
 * `verifyReplyText` of phase 28A: the model is never trusted with a number or a payment. The facts of a run are what the BACKEND wrote:
 * lines with role `system` and `tool`. Words of the customer (`user`) and the agent's own earlier lines (`assistant`) are NOT facts, so a
 * customer cannot make a number or a payment method "allowed" by saying it. A text with a link, markup, a control character, a number that
 * no fact holds, or a payment method no fact names is refused (the run then stops as `unsafe_final` and a person takes over).
 */
export type FinalReason =
  "empty" | "too_long" | "control" | "markup" | "link" | "number" | "payment_claim";

export function verifyFinalText(
  text: string,
  history: readonly AgentMessage[],
): FinalReason | null {
  const t = text.trim();
  if (t === "") return "empty";
  if (t.length > MAX_STEP_TEXT_CHARS) return "too_long";
  if (CONTROL.test(t)) return "control";
  if (/[<>]/.test(t)) return "markup";
  if (LINK.test(t)) return "link";
  const facts = history.filter((m) => m.role === "system" || m.role === "tool").map((m) => m.text);
  const allowed = new Set(facts.flatMap((f) => numbersIn(f)));
  for (const n of numbersIn(t)) if (!allowed.has(n)) return "number";
  const corpus = facts.join("\n");
  if (
    (PAYMENT_LATIN.test(t) && !PAYMENT_LATIN.test(corpus)) ||
    (PAYMENT_URDU.test(t) && !PAYMENT_URDU.test(corpus))
  )
    return "payment_claim";
  return null;
}
