import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Phase 29B guard: a shadow replay cannot have an effect outside the model call. Reads the source of this folder (not the tests; comments are removed first):
 * it may import only the gateway TYPE, the evaluation types and code of the prompts and shared packages; no order, payment, inventory,
 * delivery, conversation, outbox, job, notification, database or secret module, no tool registry, no SQL, no route.
 */
const dir = dirname(fileURLToPath(import.meta.url));
const sources = readdirSync(dir)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map(
    (f) =>
      [
        f,
        readFileSync(join(dir, f), "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/^\s*\/\/.*$/gm, ""),
      ] as const,
  );

describe("shadow replay is safe by shape", () => {
  it("imports only the allowed modules", () => {
    const allowed = [
      /^\.\/[a-z-]+\.js$/,
      /^\.\.\/prompts\/(evaluation|eval-sets|output)\.js$/,
      /^\.\.\/gateway\/gateway\.js$/,
      /^@chatdukan\/shared$/,
    ];
    for (const [file, src] of sources) {
      for (const m of src.matchAll(/from\s+"([^"]+)"/g))
        expect(
          allowed.some((r) => r.test(m[1] ?? "")),
          `${file} imports ${m[1]}`,
        ).toBe(true);
    }
  });
  it("the gateway is imported as a type only", () => {
    for (const [file, src] of sources)
      for (const m of src.matchAll(
        /import\s+(type\s+)?\{[^}]*\}\s+from\s+"\.\.\/gateway\/gateway\.js"/g,
      ))
        expect(m[1] !== undefined, file).toBe(true);
  });
  it("no tool, no sql, no write, no route in the folder", () => {
    for (const [file, src] of sources) {
      expect(src, file).not.toMatch(/\b(insert|update|delete)\s+(into|from)?\s*public\./i);
      expect(src, file).not.toMatch(/\.(post|put|patch|delete)\(/);
      expect(src, file).not.toMatch(/inTx|enqueue|outbox|registerTool|executeTool/);
    }
  });
  it("the replay never reads or sets a prompt version status", () => {
    for (const [file, src] of sources)
      expect(src, file).not.toMatch(/\.(activate|approve|retire|setStatus)\(/);
  });
});
