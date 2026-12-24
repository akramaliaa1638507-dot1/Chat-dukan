import type { AiGateway, AiCallContext } from "../gateway/index.js";
import { buildExtractionUser } from "./prompt-input.js";
import type { GlossaryEntry } from "./prompt-input.js";
import type { TextScript } from "./normalize.js";
import { EXTRACTION_OUTPUT, UNCLEAR_EXTRACTION } from "./schema.js";
import type { Extraction } from "./schema.js";

/** The prompt task and the route (a row of `ai_routes`, chosen by the owner, item 258) of this stage. */
export const EXTRACTION_TASK = "intent_extraction";
export const EXTRACTION_ROUTE = "intent_extraction";
export const EXTRACTION_MAX_OUTPUT_TOKENS = 600;
/** Below this an order is never trusted as it is: the customer is asked (clarification over guessing). */
export const ORDER_CONFIDENCE_FLOOR_MILLI = 600;

export interface ExtractionInput {
  ctx: AiCallContext;
  /** The customer's text as it arrived. Never trusted. */
  text: string;
  /** Alias to product name pairs of this shop (phase 27 supplies them). Optional. */
  glossary?: readonly GlossaryEntry[];
}

export type ExtractionOutcome =
  | { ok: true; result: Extraction; script: TextScript; truncated: boolean }
  /** `result` is the safe answer (unclear, ask the customer). `status` is a code only. */
  | { ok: false; status: string; result: Extraction; script: TextScript; truncated: boolean };

/**
 * Post checks of our own, applied to an answer that already passed the schema: trim and drop empty item names, drop repeated items,
 * and make the model's doubt visible. A model that says `order` with no items, or with low confidence, cannot start an order: the
 * flag `needs_clarification` is forced on. This code never invents an item, a quantity or a price.
 */
export function settleExtraction(e: Extraction): Extraction {
  const seen = new Set<string>();
  const items = e.items
    .map((i) => ({
      name_text: i.name_text.trim(),
      quantity: i.quantity,
      unit: i.unit === null ? null : i.unit.trim() || null,
    }))
    .filter((i) => {
      const key = `${i.name_text.toLowerCase()}|${i.quantity ?? ""}|${i.unit ?? ""}`;
      if (i.name_text === "" || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const address_fragments = e.address_fragments.map((a) => a.trim()).filter((a) => a !== "");
  let needs = e.needs_clarification;
  if (e.intent === "unclear") needs = true;
  if (
    e.intent === "order" &&
    (items.length === 0 || e.confidence_milli < ORDER_CONFIDENCE_FLOOR_MILLI)
  )
    needs = true;
  return { ...e, items, address_fragments, needs_clarification: needs };
}

/**
 * Stage 2 of the AI pipeline (docs/02 section 14): intent and entities from ONE customer message. Goes through the AI gateway only
 * (`callPrompt`: the ACTIVE prompt, kill switch, budget, one repair attempt, run row). The caller never supplies the system text.
 * Never throws: an empty message makes no call; a refusal, a provider failure or a bad answer returns the safe `unclear` result with
 * the gateway status as the reason, and the caller then asks the customer or hands over to the merchant.
 */
export async function extractIntent(
  gateway: Pick<AiGateway, "callPrompt">,
  input: ExtractionInput,
): Promise<ExtractionOutcome> {
  const { user, normalized } = buildExtractionUser(input.text, input.glossary);
  const base = { script: normalized.script, truncated: normalized.truncated };
  if (normalized.text === "")
    return { ok: false, status: "empty", result: UNCLEAR_EXTRACTION, ...base };
  try {
    const out = await gateway.callPrompt({
      ctx: input.ctx,
      route: EXTRACTION_ROUTE,
      kind: "structured",
      task: EXTRACTION_TASK,
      output: EXTRACTION_OUTPUT,
      user,
      maxOutputTokens: EXTRACTION_MAX_OUTPUT_TOKENS,
    });
    if (!out.ok) return { ok: false, status: out.status, result: UNCLEAR_EXTRACTION, ...base };
    return { ok: true, result: settleExtraction(out.data), ...base };
  } catch {
    return { ok: false, status: "error", result: UNCLEAR_EXTRACTION, ...base };
  }
}
