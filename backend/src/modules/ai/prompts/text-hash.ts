import { createHash } from "node:crypto";

/** sha256 of the UTF-8 text, 64 hex characters. The database computes the same value for `prompt_versions.content_hash`. */
export function hashPromptText(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
