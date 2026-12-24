/**
 * Phase 33A-2: the redacted copy of a tool input that is stored in `ai_tool_calls.input_redacted` (docs/05 section 12 item 1).
 * Made by code, never by the model or the tool. Rule: NO free text is kept. A string that is exactly a UUID stays (an id says nothing
 * about a person); every other string becomes `[text:<length>]`. Numbers, booleans and null stay. Depth, list length and key count are
 * capped, and the whole copy is cut to `{"_truncated":true}` when it would be over 4000 bytes (the table allows 4096).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_REDACTED_BYTES = 4000;
const MAX_DEPTH = 4;
const MAX_ITEMS = 20;

function walk(value: unknown, depth: number): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : "[number]";
  if (typeof value === "string")
    return UUID.test(value) ? value : `[text:${Array.from(value).length}]`;
  if (depth >= MAX_DEPTH) return "[deep]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => walk(v, depth + 1));
    return value.length > MAX_ITEMS ? [...items, `[+${value.length - MAX_ITEMS} more]`] : items;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as object);
    for (const k of keys.slice(0, MAX_ITEMS))
      out[k.slice(0, 40)] = walk((value as Record<string, unknown>)[k], depth + 1);
    if (keys.length > MAX_ITEMS) out["_more_keys"] = keys.length - MAX_ITEMS;
    return out;
  }
  return "[unsupported]";
}

/** Always returns a JSON object (the table needs one). */
export function redactToolInput(input: unknown): Record<string, unknown> {
  const copy = walk(input, 0);
  const object: Record<string, unknown> =
    copy !== null && typeof copy === "object" && !Array.isArray(copy)
      ? (copy as Record<string, unknown>)
      : { value: copy };
  return Buffer.byteLength(JSON.stringify(object), "utf8") > MAX_REDACTED_BYTES
    ? { _truncated: true }
    : object;
}
