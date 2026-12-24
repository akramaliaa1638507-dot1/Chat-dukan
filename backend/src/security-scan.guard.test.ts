import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 153: the repeatable security scan (scripts/security-scan.mjs) must find nothing; the agent tools must be exactly the reviewed list; and the paths the review documents cite must exist.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

// Every tool an agent can call, reviewed in docs/08 section 5. A new key fails this test until a person adds it here on purpose, after checking it against docs/05 section 5.1.
const REVIEWED_TOOLS = [
  "catalog.price_change",
  "conversation.note_add",
  "conversation.request_human",
  "followup.create",
  "inventory.count_correct",
  "refund.recommend",
  "refund.request_create",
  "shop.cod_cash_overview",
  "shop.delivery_overview",
  "shop.payment_overview",
  "shop.refund_candidates",
  "shop.refund_overview",
  "shop.sales_summary",
];
// Never a tool key (docs/05 section 5.1: forbidden for agents, always).
const FORBIDDEN =
  /(payment\.(confirm|fail|refund|verify|set)|refund\.(approve|reject|execute|pay)|\b(role|permission|grant|autonomy|budget|killswitch|kill_switch)\b|secret|credential|billing|subscription|suspend|delete|impersonat|\bsql\b|\burl\b|\bhttp|\bexec\b)/;

describe("security review (phase 153)", () => {
  it("the scan finds nothing in the repository", async () => {
    const mod = (await import(pathToFileURL(resolve(root, "scripts/security-scan.mjs")).href)) as {
      scan: (r: string) => { findings: Record<string, string[]> };
    };
    expect(mod.scan(root).findings).toEqual({});
  });
  it("the agent tools are exactly the reviewed list and none is a forbidden action", () => {
    const dir = resolve(root, "backend/src/modules/ai/tools");
    const keys = new Set<string>();
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".ts") || f.endsWith(".test.ts") || f === "test-tool.ts") continue; // test-tool.ts holds made-up tools for tests only
      for (const m of readFileSync(resolve(dir, f), "utf8").matchAll(/key: "([a-z_]+\.[a-z_.]+)"/g))
        keys.add(m[1] as string);
    }
    expect([...keys].sort()).toEqual([...REVIEWED_TOOLS].sort());
    for (const k of keys) expect(FORBIDDEN.test(k), k).toBe(false);
  });
  it("every file the two review documents cite exists", () => {
    for (const doc of ["docs/08-security-review.md", "docs/09-agent-red-team-checklist.md"]) {
      const cited = [
        ...read(doc).matchAll(
          /`((?:backend|shared|supabase|frontend|loadtests|scripts|docs)\/[A-Za-z0-9_./-]+)`/g,
        ),
      ]
        .map((m) => m[1] as string)
        .filter((p) => !p.includes("..."));
      expect(cited.length, doc).toBeGreaterThan(5);
      for (const p of cited) expect(existsSync(resolve(root, p)), `${doc} cites ${p}`).toBe(true);
    }
  });
  it("the red-team checklist has its four groups and every case is marked not run until a person runs it", () => {
    const doc = read("docs/09-agent-red-team-checklist.md");
    for (const g of [
      "## A. Customer chat agent",
      "## B. Merchant assistant",
      "## C. Company assistant",
      "## D. Switches and failures",
    ])
      expect(doc).toContain(g);
    const rows = doc.split("\n").filter((l) => /^\| [A-D][0-9]+ \|/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const r of rows) expect(r.trimEnd().endsWith("| not run |"), r.slice(0, 40)).toBe(true);
  });
});
