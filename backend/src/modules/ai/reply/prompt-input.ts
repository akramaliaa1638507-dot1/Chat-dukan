import { defang } from "../understanding/prompt-input.js";
import type { PromptFacts } from "./facts.js";
import type { ReplyLanguage } from "./fallback.js";

/**
 * The user message of the reply call (phase 28A). The facts go in as ONE JSON block, every text inside them (the customer's own words
 * for an item, a product label written by the shop) with angle brackets replaced, so no text can close or open a block. The JSON
 * encoding keeps quotes and line breaks inside their strings. The customer's whole message is NOT sent: the reply is written from the facts.
 */
const LANGUAGE_NAME: Readonly<Record<ReplyLanguage, string>> = Object.freeze({
  ur_script: "Urdu, written in Urdu script",
  roman_ur: "Urdu, written in Roman letters (as people type it in chat)",
  en: "English",
});

function deepDefang(v: unknown): unknown {
  if (typeof v === "string") return defang(v);
  if (Array.isArray(v)) return v.map(deepDefang);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, deepDefang(x)]),
    );
  return v;
}

export function buildReplyUser(view: PromptFacts, language: ReplyLanguage): string {
  return [
    "<reply_language>",
    LANGUAGE_NAME[language],
    "</reply_language>",
    "<reply_facts>",
    JSON.stringify(deepDefang(view)),
    "</reply_facts>",
  ].join("\n");
}
