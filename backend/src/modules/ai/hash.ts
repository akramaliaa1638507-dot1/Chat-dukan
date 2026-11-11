import { createHash } from "node:crypto";

/** JSON with object keys sorted at every level, so equal data always gives equal text. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(",")}}`;
}

/**
 * Hash of a tool input for audit rows and tool call records (docs/05 section 12 item 1): lets a reviewer prove two
 * calls had the same input, and idempotency keys be derived, without storing the input itself.
 */
export function hashToolInput(input: unknown): string {
  return createHash("sha256").update(canonical(input), "utf8").digest("hex");
}
