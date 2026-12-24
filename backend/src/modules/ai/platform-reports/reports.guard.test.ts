import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 91 (old name 33D part 3): text checks over the report builders. They fail when the builders read anything but the eight platform_ops views,
// when SQL appears outside source.ts, when a model, the network or a write path is added here, or when a column with content or a person is selected.
const dir = new URL("./", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const read = (f: string): string => readFileSync(new URL(f, dir), "utf8");
const source = read("source.ts");
const sqlTexts = [...source.matchAll(/(?:`|")(select [\s\S]*?)(?:`|")(?:,|\))/g)].map(
  (m) => m[1] as string,
);
const views = [
  "ai_usage_daily",
  "ai_cost_by_shop_daily",
  "agent_runs_daily",
  "ai_budgets_state",
  "ai_kill_switches_state",
  "job_queue_state",
  "webhook_event_state",
  "cost_entries_current",
];

describe("report builders: what they may read and do", () => {
  it("source.ts reads exactly the eight platform_ops views and no table", () => {
    const from = [...source.matchAll(/\bfrom ([a-z_]+\.[a-z_]+)/g)].map((m) => m[1]);
    expect([...new Set(from)].sort()).toEqual(views.map((v) => `platform_ops.${v}`).sort());
    expect(source).not.toMatch(/\b(public|private)\.[a-z_]+/);
    expect(sqlTexts.length).toBe(8);
  });
  it("only SELECT statements, no value written into the text, no write", () => {
    for (const t of sqlTexts) expect(t.trimStart().startsWith("select ")).toBe(true);
    expect(source).not.toMatch(
      /\b(insert|update|delete|truncate|alter|drop|create|grant|execute)\b\s/i,
    );
    for (const t of sqlTexts) expect(t).not.toMatch(/\$\{(?!COLS\.)/);
  });
  it("never selects content, a person, free text, a payload or a secret", () => {
    expect(source).not.toMatch(
      /\b(payload|message|content|body|reason|note|last_error|entered_by|set_by|external_account_id|customer_id|conversation_id|correlation_id|error_reason|prompt|summary|idempotency_key)\b/,
    );
    expect(source).not.toMatch(/\b(customers|messages|orders|payments|products|conversations)\b/);
  });
  it("no other file runs SQL, calls a model or the network, or writes anywhere", () => {
    for (const f of files.filter((x) => x !== "source.ts")) {
      const t = read(f);
      expect(t, f).not.toMatch(/\bq\.query|\.query\(|from "pg"|db\/pool|select .* from /);
      expect(t, f).not.toMatch(
        /gateway|provider\/|fetch\(|https?:\/\/|process\.env|writeFile|console\./,
      );
    }
  });
  it("builders read through the PlatformOpsSource port only", () => {
    expect(read("builders.ts")).toContain("PlatformOpsSource");
    expect(read("builders.ts")).not.toMatch(/Queryable/);
  });
});
