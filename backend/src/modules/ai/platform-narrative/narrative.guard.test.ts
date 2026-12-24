import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 94: text checks over the report narrative. They fail when the narrative path reaches a table, stores a narrative the check did not accept,
// lets the model into the figures, or starts to send or log anything.
const dir = new URL("./", import.meta.url);
const files = readdirSync(dir).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".test-support.ts"),
);
const read = (f: string): string => readFileSync(new URL(f, dir), "utf8");
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("report narrative: what it may do", () => {
  it("only store.ts runs SQL, and it calls exactly the two worker-only functions of migration 39", () => {
    for (const f of files.filter((x) => x !== "store.ts"))
      expect(strip(read(f)), f).not.toMatch(
        /\.query\(|inJobTx|inShopTx|inUserTx|inAgentTx|db\/pool/,
      );
    const s = strip(read("store.ts"));
    expect([...new Set([...s.matchAll(/private\.([a-z_]+)\(/g)].map((m) => m[1]))].sort()).toEqual([
      "finish_platform_report",
      "store_platform_report",
    ]);
    expect(s).not.toMatch(
      /\b(public\.|insert into|update public|delete from|mark_platform_report_delivered)/i,
    );
  });
  it("the checked flag is true only in finishReport, and finishReport is called only with a stored narrative text", () => {
    expect(strip(read("store.ts"))).toContain("finish_platform_report($1::uuid, $2, true)");
    const p = strip(read("produce.ts"));
    expect(p).toMatch(/if \(out\.narrative === null\) return/);
    expect(p.indexOf("out.narrative === null")).toBeLessThan(p.indexOf("finishReport("));
  });
  it("the narrator is judged by code after the call, against the same cut tables the model saw", () => {
    const n = strip(read("narrate.ts"));
    expect(n).toMatch(/shown = tablesForModel\(tables\)/);
    expect(n).toMatch(/narrativeUserText\(shown\)/);
    expect(n).toMatch(/checkNarrative\(text, shown\)/);
    expect(n.indexOf("callPrompt(")).toBeLessThan(n.indexOf("checkNarrative("));
  });
  it("the call is a platform call with no shop, and the model cannot choose the scope", () => {
    const n = strip(read("narrate.ts"));
    expect(n).toContain('scope: "platform", agentKind: "company_assistant"');
    expect(n).toContain("shopId: null");
  });
  it("the check is pure: no model, no network, no database, no clock, no randomness", () => {
    for (const f of ["consistency.ts", "input.ts", "schema.ts"])
      expect(strip(read(f)), f).not.toMatch(
        /gateway|fetch\(|process\.env|Date\.now|new Date|Math\.random|\.query\(/,
      );
  });
  it("nothing here logs, sends an email or reads the environment", () => {
    for (const f of files)
      expect(strip(read(f)), f).not.toMatch(
        /console\.|logger|pino|sendgrid|process\.env|mark_platform_report_delivered/i,
      );
  });
  it("imports only the gateway types, the report types and the prompt output helper", () => {
    for (const f of files) {
      for (const m of strip(read(f)).matchAll(/from "(\.\.?\/[^"]+)"/g)) {
        expect(m[1], `${f}: ${m[1]}`).toMatch(
          /^\.\/|^\.\.\/(platform-reports\/index|gateway\/index|prompts\/output)\.js$|^\.\.\/\.\.\/\.\.\/db\/pool\.js$/,
        );
      }
    }
  });
});
