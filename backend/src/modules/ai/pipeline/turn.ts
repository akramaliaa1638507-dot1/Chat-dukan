import type { AiCallContext, AiGateway } from "../gateway/index.js";
import { extractIntent } from "../understanding/index.js";
import type { GlossaryEntry, Intent } from "../understanding/index.js";
import type { ItemInput, MatchingService } from "../matching/index.js";
import type { AddressDraft, OrderContextService } from "../validation/index.js";
import {
  buildItemInfoFacts,
  buildReplyFacts,
  buildShopInfoFacts,
  fixedText,
  generateReply,
  replyLanguageOf,
} from "../reply/index.js";
import type {
  HandoverReason,
  InfoFocus,
  ReplyFacts,
  ReplyResult,
  ShopInfoTopic,
} from "../reply/index.js";

/**
 * The reply pipeline for ONE inbound customer message (phase 28B-1, docs/02 section 14 stages 2, 3, 4 and 7). It only DECIDES and WRITES
 * the reply: it sends nothing, saves nothing, flags nothing. The caller (28B-2) sends `reply.text` and, when `reply.needsMerchant` is
 * true, flags the conversation for a person of the shop. Every dependency is passed in, so the whole flow is tested with fakes.
 * Handled here: an ORDER message (extract, match and price, check the address side, ask or summarize), and since 28B-3 the questions:
 * a greeting, a question about a product, its price or its stock (`matching.lookup`), a question about delivery or payment (the same
 * `context.check`). Everything else is a safe hand-over (the fixed text and a flag): a complaint, a request for a person, a question
 * about an order (no order table yet), and the customer's "yes" or cancellation (stage 6 is a later phase).
 */
export interface TurnDeps {
  gateway: Pick<AiGateway, "callPrompt">;
  /** `lookup` is optional: a pipeline built without it hands the item questions over to a person (reason `no_lookup`). */
  matching: Pick<MatchingService, "resolve"> & Partial<Pick<MatchingService, "lookup">>;
  context: Pick<OrderContextService, "check">;
  /** Alias to product name pairs of the shop for the extraction (optional; a failure here is ignored, the extraction then runs without). */
  glossary?: (shopId: string) => Promise<readonly GlossaryEntry[]>;
}

export interface TurnInput {
  ctx: AiCallContext;
  /** The customer's text as it arrived. Never trusted. */
  text: string;
  /** The address known so far (a saved address of the customer, or what they already answered). Missing parts become questions. */
  address?: AddressDraft;
}

export interface TurnResult {
  /** `unclear` when the extraction failed. */
  intent: Intent;
  /** Null when the extraction worked; otherwise the status code of the failure. */
  extractionStatus: string | null;
  /** The mode of the reply, or `fixed` when the pipeline itself failed before any mode was chosen. */
  mode: ReplyFacts["mode"] | "fixed";
  reply: ReplyResult;
}

const HUMAN_INTENTS: readonly Intent[] = ["complaint", "human_request"];
const ITEM_QUESTIONS: Readonly<Partial<Record<Intent, InfoFocus>>> = {
  product_question: "product",
  price_question: "price",
  stock_question: "stock",
};
const SHOP_QUESTIONS: Readonly<Partial<Record<Intent, ShopInfoTopic>>> = {
  delivery_question: "delivery",
  payment_question: "payment",
};

/** Never throws: any failure inside becomes the fixed English text with a reason, for the caller to send and flag. */
export async function runReplyTurn(deps: TurnDeps, input: TurnInput): Promise<TurnResult> {
  try {
    return await run(deps, input);
  } catch {
    return {
      intent: "unclear",
      extractionStatus: "error",
      mode: "fixed",
      reply: {
        text: fixedText("en"),
        source: "fixed",
        needsMerchant: true,
        reason: "pipeline_error",
      },
    };
  }
}

async function run(deps: TurnDeps, input: TurnInput): Promise<TurnResult> {
  const { ctx } = input;
  const shopId = ctx.shopId;
  if (ctx.scope !== "shop" || shopId === null)
    return handover(deps, input, "unclear", "other", null, "no_shop");

  let glossary: readonly GlossaryEntry[] = [];
  if (deps.glossary) {
    try {
      glossary = await deps.glossary(shopId);
    } catch {
      glossary = [];
    }
  }
  const ex = await extractIntent(deps.gateway, { ctx, text: input.text, glossary });
  const language = ex.result.language;
  const status = ex.ok ? null : ex.status;
  if (!ex.ok) return handover(deps, input, ex.result.intent, language, status, "extraction_failed");

  const intent = ex.result.intent;
  if (HUMAN_INTENTS.includes(intent))
    return handover(deps, input, intent, language, status, "human_request");
  if (intent === "order_status")
    return handover(deps, input, intent, language, status, "order_status_unavailable");
  if (intent === "greeting")
    return say(deps, input, intent, language, status, { mode: "greeting" });
  const focus = ITEM_QUESTIONS[intent];
  if (focus !== undefined)
    return itemQuestion(deps, input, intent, language, status, focus, shopId, ex.result.items);
  const topic = SHOP_QUESTIONS[intent];
  if (topic !== undefined)
    return shopQuestion(deps, input, intent, language, status, topic, shopId);
  if (intent !== "order")
    return handover(deps, input, intent, language, status, "intent_not_handled");

  const resolution = await deps.matching.resolve(shopId, ex.result.items);
  const context = await deps.context.check(shopId, input.address ?? {});
  const facts = buildReplyFacts(resolution, context);
  const reply = await generateReply(deps.gateway, {
    ctx,
    facts,
    language: replyLanguageOf(language),
  });
  return { intent, extractionStatus: status, mode: facts.mode, reply };
}

async function handover(
  deps: TurnDeps,
  input: TurnInput,
  intent: Intent,
  language: string,
  extractionStatus: string | null,
  reason: HandoverReason,
): Promise<TurnResult> {
  const facts: ReplyFacts = { mode: "handover", reason };
  const reply = await generateReply(deps.gateway, {
    ctx: input.ctx,
    facts,
    language: replyLanguageOf(language),
  });
  return { intent, extractionStatus, mode: "handover", reply };
}

async function say(
  deps: TurnDeps,
  input: TurnInput,
  intent: Intent,
  language: string,
  extractionStatus: string | null,
  facts: ReplyFacts,
): Promise<TurnResult> {
  const reply = await generateReply(deps.gateway, {
    ctx: input.ctx,
    facts,
    language: replyLanguageOf(language),
  });
  return { intent, extractionStatus, mode: facts.mode, reply };
}

/** Price, stock state or "do you have": the same matching as an order, no quantity, nothing promised. No item named means we ask which. */
async function itemQuestion(
  deps: TurnDeps,
  input: TurnInput,
  intent: Intent,
  language: string,
  status: string | null,
  focus: InfoFocus,
  shopId: string,
  items: readonly ItemInput[],
): Promise<TurnResult> {
  if (!deps.matching.lookup) return handover(deps, input, intent, language, status, "no_lookup");
  const found = await deps.matching.lookup(shopId, items);
  return say(deps, input, intent, language, status, buildItemInfoFacts(found, focus));
}

/** Delivery or payment: the stage 4 check with the address known so far; without a usable city the reply asks for the city. */
async function shopQuestion(
  deps: TurnDeps,
  input: TurnInput,
  intent: Intent,
  language: string,
  status: string | null,
  topic: ShopInfoTopic,
  shopId: string,
): Promise<TurnResult> {
  const checked = await deps.context.check(shopId, input.address ?? {});
  return say(
    deps,
    input,
    intent,
    language,
    status,
    buildShopInfoFacts(topic, checked, input.address?.city ?? null),
  );
}
