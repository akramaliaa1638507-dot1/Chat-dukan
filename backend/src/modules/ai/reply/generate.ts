import type { AiGateway, AiCallContext } from "../gateway/index.js";
import { toPromptFacts } from "./facts.js";
import type { ReplyFacts } from "./facts.js";
import { fixedText } from "./fallback.js";
import type { ReplyLanguage } from "./fallback.js";
import { buildReplyUser } from "./prompt-input.js";
import { REPLY_OUTPUT } from "./schema.js";
import { verifyReplyText } from "./verify.js";

/** The prompt task and the route (a row of `ai_routes`, chosen by the owner, item 258) of this stage. */
export const REPLY_TASK = "customer_reply";
export const REPLY_ROUTE = "customer_reply";
export const REPLY_MAX_OUTPUT_TOKENS = 500;

export interface ReplyInput {
  ctx: AiCallContext;
  facts: ReplyFacts;
  language: ReplyLanguage;
}

/**
 * `source` `ai`: the model wrote the text and it passed our check. `fixed`: the safe text (no AI text at all). A fixed text always has
 * `needsMerchant` true and a `reason` (a code, never provider text): the caller flags the conversation for a person of the shop.
 */
export interface ReplyResult {
  text: string;
  source: "ai" | "fixed";
  needsMerchant: boolean;
  reason: string | null;
}

const fixed = (language: ReplyLanguage, reason: string): ReplyResult => ({
  text: fixedText(language),
  source: "fixed",
  needsMerchant: true,
  reason,
});

/**
 * Stage 7 of the AI pipeline (docs/02 section 14): the customer-facing text, written from facts the backend validated. Goes through the
 * AI gateway only (`callPrompt`: the ACTIVE prompt, kill switch, budget, one repair attempt, run row). The caller never supplies the system
 * text. Never throws: a hand-over makes no call; a refusal, a provider failure, a bad answer, or a text our check refuses returns the
 * fixed safe text with the reason, and the caller flags the conversation for the merchant.
 */
export async function generateReply(
  gateway: Pick<AiGateway, "callPrompt">,
  input: ReplyInput,
): Promise<ReplyResult> {
  const { facts, language } = input;
  if (facts.mode === "handover") return fixed(language, `handover:${facts.reason}`);
  const view = toPromptFacts(facts);
  if (view === null) return fixed(language, "facts_unusable");
  try {
    const out = await gateway.callPrompt({
      ctx: input.ctx,
      route: REPLY_ROUTE,
      kind: "structured",
      task: REPLY_TASK,
      output: REPLY_OUTPUT,
      user: buildReplyUser(view, language),
      maxOutputTokens: REPLY_MAX_OUTPUT_TOKENS,
    });
    if (!out.ok) return fixed(language, out.status);
    const bad = verifyReplyText(out.data.text, view);
    if (bad !== null) return fixed(language, `unsafe_${bad}`);
    return { text: out.data.text.trim(), source: "ai", needsMerchant: false, reason: null };
  } catch {
    return fixed(language, "error");
  }
}
