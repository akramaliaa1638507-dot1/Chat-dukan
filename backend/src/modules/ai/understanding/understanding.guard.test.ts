import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXTRACTION_EVAL_SET } from "./eval-set.js";
import { EXTRACTION_KEY, EXTRACTION_OUTPUT, INTENTS, LANGUAGES } from "./schema.js";
import { evalTaskFor } from "../prompts/eval-sets.js";

const read = (f: string): string => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
const code = (f: string): string =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("understanding guards (phase 26)", () => {
  it("extraction goes through callPrompt only and never supplies system text or reaches a provider or the database", () => {
    const t = code("extract.ts");
    expect(t).toMatch(/gateway\.callPrompt\(/);
    expect(t).not.toMatch(/gateway\.call\(|system:|provider\/|db\/pool|\.query\(/);
  });
  it("the pure stages import no database, network or provider code", () => {
    for (const f of ["normalize.ts", "prompt-input.ts", "schema.ts"])
      expect(code(f)).not.toMatch(/db\/pool|fetch\(|provider\/|process\.env/);
  });
  it("the provider schema and the validator list the same intents and languages", () => {
    const props = (
      EXTRACTION_OUTPUT.jsonSchema as { properties: Record<string, { enum?: string[] }> }
    ).properties;
    expect(props["intent"]?.enum).toEqual([...INTENTS]);
    expect(props["language"]?.enum).toEqual([...LANGUAGES]);
    expect(EXTRACTION_OUTPUT.key).toBe(EXTRACTION_KEY);
  });
  it("the provider schema is strict: every property is required and nothing extra is allowed", () => {
    const s = EXTRACTION_OUTPUT.jsonSchema as {
      required: string[];
      properties: object;
      additionalProperties: boolean;
    };
    expect(s.additionalProperties).toBe(false);
    expect([...s.required].sort()).toEqual(Object.keys(s.properties).sort());
  });
  it("the evaluation set is registered for the task and its cases use real intents and the production message builder", () => {
    expect(evalTaskFor("intent_extraction")?.set).toBe(EXTRACTION_EVAL_SET);
    for (const c of EXTRACTION_EVAL_SET.cases) {
      // Phase 29A: a case names its intent with `equals`, or a list of allowed intents with `oneOf`, or (one case) checks `needs_clarification`.
      const named =
        c.equals?.["intent"] !== undefined ? [c.equals["intent"]] : (c.oneOf?.["intent"] ?? []);
      if (named.length === 0) expect(c.equals?.["needs_clarification"]).toBe(true);
      for (const n of named) expect(INTENTS as readonly string[]).toContain(n);
      expect(c.user.startsWith("<customer_message>\n")).toBe(true);
    }
    expect(read("eval-set.ts")).toMatch(/buildExtractionUser/);
  });
  it("the set covers Urdu script, Roman Urdu, English and mixed text", () => {
    const users = EXTRACTION_EVAL_SET.cases.map((c) => c.user).join("\n");
    expect(users).toMatch(/[\u0600-\u06FF]/);
    expect(users).toMatch(/mujhe|kitne/);
    expect(users).toMatch(/Do you accept/);
    expect(EXTRACTION_EVAL_SET.cases.length).toBeGreaterThanOrEqual(15);
  });
});
