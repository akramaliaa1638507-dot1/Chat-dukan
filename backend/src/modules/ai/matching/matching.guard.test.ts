import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string): string => readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
const code = (f: string): string =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const sql = readFileSync(
  new URL("../../../../../supabase/migrations/20261121140000_product_aliases.sql", import.meta.url),
  "utf8",
);

describe("matching guards (phase 27-1)", () => {
  it("the pure stages touch no database, network, provider or environment", () => {
    for (const f of ["score.ts", "matcher.ts", "quote.ts", "resolve.ts"])
      expect(code(f)).not.toMatch(
        /db\/pool|\.query\(|fetch\(|provider\/|gateway\/|process\.env|Math\.random|Date\.now/,
      );
  });
  it("the repo only reads: no insert, update or delete, and every statement names the shop", () => {
    const t = code("repo.ts");
    expect(t).not.toMatch(/\b(insert|update|delete)\b\s+(into|from|public)/i);
    expect(t.match(/shop_id = \$1|where id = \$1/g)!.length).toBeGreaterThanOrEqual(3);
  });
  it("the service reads in one agent transaction and calls no AI", () => {
    const t = code("service.ts");
    expect(t).toMatch(/inAgentTx/);
    expect(t).not.toMatch(/inShopTx|inUserTx|inJobTx|callPrompt|gateway/);
  });
  it("money is never a float: no price is parsed from text and totals use BigInt", () => {
    expect(code("quote.ts")).toMatch(/BigInt/);
    expect(code("matcher.ts")).not.toMatch(/parseFloat|parseInt/);
  });
  it("migration 29: row security, no client access, no delete grant, human only, shop pinned", () => {
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(/revoke all on public\.product_aliases from public, anon, authenticated/);
    expect(sql).not.toMatch(/grant[^;]*\bdelete\b/i);
    expect(sql).toMatch(/require_human_actor/);
    expect(sql).toMatch(/shop_id = private\.current_shop_id\(\)/);
    expect(sql).toMatch(/foreign key \(shop_id, product_id, variant_id\)/);
  });
});
