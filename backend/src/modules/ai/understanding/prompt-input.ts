/**
 * The user message of the extraction call (phase 26). Customer text is UNTRUSTED (docs/02 section 14, safety): it is normalized, cut,
 * put inside one labeled block, and the characters that could close or open a block are replaced, so the text cannot pretend to be
 * an instruction or a second block. The shop glossary (alias to product name, from the shop's own catalog) goes in a second block.
 * The same function builds the evaluation messages, so the judge sees exactly what production sends.
 */
import { normalizeText } from "./normalize.js";

export const MAX_GLOSSARY_ENTRIES = 50;
export const MAX_GLOSSARY_FIELD = 80;
export interface GlossaryEntry {
  alias: string;
  name: string;
}

/** Angle brackets become look-alike marks, so no tag can be closed or opened from inside the text. */
export function defang(text: string): string {
  return text.replace(/</g, "\u2039").replace(/>/g, "\u203A");
}

const oneLine = (s: string): string =>
  defang(normalizeText(s).text.replace(/[\r\n=]+/g, " "))
    .slice(0, MAX_GLOSSARY_FIELD)
    .trim();

export function buildExtractionUser(
  rawText: string,
  glossary: readonly GlossaryEntry[] = [],
): { user: string; normalized: ReturnType<typeof normalizeText> } {
  const normalized = normalizeText(rawText);
  const lines: string[] = [];
  for (const g of glossary.slice(0, MAX_GLOSSARY_ENTRIES)) {
    const alias = oneLine(g.alias);
    const name = oneLine(g.name);
    if (alias && name) lines.push(`${alias} = ${name}`);
  }
  const parts = ["<customer_message>", defang(normalized.text), "</customer_message>"];
  if (lines.length > 0) parts.push("<shop_glossary>", ...lines, "</shop_glossary>");
  return { user: parts.join("\n"), normalized };
}
