import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPLY_KEY, REPLY_OUTPUT, replySchema } from "./schema.js";
import { FALLBACK_TEXT } from "./fallback.js";
import { verifyReplyText } from "./verify.js";
import { REPLY_EVAL_SET } from "./eval-set.js";
import { evalTaskFor } from "../prompts/eval-sets.js";
import { REPLY_ROUTE, REPLY_TASK } from "./generate.js";

const read = (f: string): string => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
const code = (f: string): string =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("reply guards (phase 28A)", () => {
  it("reply generation goes through callPrompt only and never supplies system text or reaches a provider or the database", () => {
    const t = code("generate.ts");
    expect(t).toMatch(/gateway\.callPrompt\(/);
    expect(t).not.toMatch(/gateway\.call\(|system:|provider\/|db\/pool|\.query\(/);
  });
  it("the pure stages touch no database, network, provider, environment, clock or randomness", () => {
    for (const f of ["facts.ts", "verify.ts", "fallback.ts", "prompt-input.ts", "schema.ts"]) {
      expect(code(f)).not.toMatch(
        /db\/pool|\.query\(|fetch\(|provider\/|gateway\/|process\.env|Math\.random|Date\.now|new Date/,
      );
    }
  });
  it("the answer format is the code's own: key reply_v1, one required text, nothing extra", () => {
    expect(REPLY_OUTPUT.key).toBe(REPLY_KEY);
    expect(REPLY_KEY).toBe("reply_v1");
    const s = REPLY_OUTPUT.jsonSchema as {
      required: string[];
      properties: object;
      additionalProperties: boolean;
    };
    expect(s.additionalProperties).toBe(false);
    expect([...s.required].sort()).toEqual(Object.keys(s.properties).sort());
    expect(replySchema.safeParse({ text: "ok", extra: 1 }).success).toBe(false);
    expect(replySchema.safeParse({ text: "" }).success).toBe(false);
  });
  it("the model never gets the customer's whole message, ids or the system text", () => {
    expect(code("prompt-input.ts")).not.toMatch(
      /customer_message|rawText|variantId|productId|shopId/,
    );
    expect(code("facts.ts")).not.toMatch(/variantId:|productId:|shopId/);
  });
  it("the verifier runs on every AI text before it is returned", () => {
    const t = code("generate.ts");
    expect(t.indexOf("verifyReplyText(")).toBeGreaterThan(t.indexOf("callPrompt("));
    expect(t).toMatch(/source: "ai"/);
  });
  it("the fixed texts carry no number, no link, no payment name and no Devanagari, and pass the verifier", () => {
    for (const text of Object.values(FALLBACK_TEXT)) {
      expect(text).not.toMatch(/[0-9\u0660-\u0669\u06F0-\u06F9]/);
      expect(text).not.toMatch(/[\u0900-\u097F]/);
      expect(verifyReplyText(text, {})).toBeNull();
    }
    expect(Object.keys(FALLBACK_TEXT).sort()).toEqual(["en", "roman_ur", "ur_script"]);
  });
  it("every fixed result asks for a person of the shop (needsMerchant true)", () => {
    const t = code("generate.ts");
    expect(t).toMatch(/source: "fixed", needsMerchant: true/);
    expect(t).not.toMatch(/source: "fixed", needsMerchant: false/);
  });
  it("the evaluation set is registered for the task and every case sends what production sends", () => {
    const t = evalTaskFor("customer_reply");
    expect(t?.set).toBe(REPLY_EVAL_SET);
    expect(t?.route).toBe(REPLY_ROUTE);
    expect(REPLY_TASK).toBe("customer_reply");
    expect(REPLY_EVAL_SET.output.key).toBe(REPLY_KEY);
    expect(REPLY_EVAL_SET.cases.length).toBeGreaterThanOrEqual(8);
    for (const c of REPLY_EVAL_SET.cases) {
      expect(c.user.startsWith("<reply_language>\n")).toBe(true);
      expect(c.user).toMatch(/<reply_facts>\n\{/);
      // Phase 29A: a plain case names what the text must contain; a hard case names what it must never say.
      expect(c.includes?.["text"] !== undefined || c.excludes?.["text"] !== undefined).toBe(true);
    }
    expect(read("eval-set.ts")).toMatch(/buildReplyUser/);
    const users = REPLY_EVAL_SET.cases.map((c) => c.user).join("\n");
    expect(users).toMatch(/Roman letters/);
    expect(users).toMatch(/confirm_summary/);
    expect(users).toMatch(/item_not_found/);
  });
});
