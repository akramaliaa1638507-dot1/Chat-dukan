import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 121 (old name 39A part 1): text checks over migration 50, the read-only reports of the merchant AI. They fail when a report takes a shop from the caller, can
// change anything, is open to a role that is not the worker, returns a person or free text, or reads a table the AI has no business with. The SQL itself is tested in
// supabase/tests/ai_reports.sql (not run yet).
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261213120000_ai_reports.sql", import.meta.url),
  "utf8",
);
const body = sql.replace(/^--.*$/gm, "");
const fns = [
  ...body.matchAll(
    /create function private\.(ai_report_[a-z_]+)\(([^)]*)\)\s*returns ([\s\S]*?)\$\$([\s\S]*?)\$\$;/g,
  ),
].map((m) => ({
  name: m[1] as string,
  args: (m[2] as string).trim(),
  returns: m[3] as string,
  code: m[4] as string,
}));
const reports = fns.filter((f) => f.name !== "ai_report_shop");

describe("migration 50: AI reports", () => {
  it("has the guard and six reports", () => {
    expect(fns.map((f) => f.name).sort()).toEqual([
      "ai_report_cod_cash",
      "ai_report_deliveries",
      "ai_report_payments",
      "ai_report_refunds",
      "ai_report_returns",
      "ai_report_sales",
      "ai_report_shop",
    ]);
  });
  it("every function is a definer function with an empty search path, and no function takes a shop or an id", () => {
    expect((body.match(/security definer/g) ?? []).length).toBe(fns.length);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(fns.length);
    for (const f of fns) expect(f.args, f.name).toMatch(/^(p_days integer)?$/);
    expect(body).not.toMatch(/\bp_shop|\bp_[a-z_]*id\b/);
  });
  it("every report asks the guard first, which needs an AI run in a shop and a period of 1 to 366 days", () => {
    for (const f of reports)
      expect(f.code, f.name).toMatch(/v_shop uuid := private\.ai_report_shop\(/);
    const guard = fns.find((f) => f.name === "ai_report_shop")?.code ?? "";
    expect(guard).toContain("private.current_shop_id()");
    expect(guard).toContain("private.current_actor_type() <> 'ai'");
    expect(guard).toContain("p_days is null or p_days < 1 or p_days > 366");
  });
  it("every report is limited to the shop of the run and changes nothing", () => {
    for (const f of reports) {
      expect(f.code, f.name).toMatch(/shop_id = v_shop/);
      expect(f.code, f.name).not.toMatch(
        /\b(insert|update|delete|truncate|alter|drop|create|perform|execute)\b/i,
      );
    }
  });
  it("reads only orders, payments, deliveries, refunds and returns, and never a customer, a message or a secret", () => {
    const tables = new Set(
      [...body.matchAll(/\b(?:from|join)\s+public\.([a-z_]+)/g)].map((m) => m[1]),
    );
    expect([...tables].sort()).toEqual(["deliveries", "orders", "payments", "refunds", "returns"]);
  });
  it("returns only counts, sums, times, codes and the keys of a method, never a name, a contact, an id or free text", () => {
    for (const f of reports) {
      const cols = [...f.returns.matchAll(/(\w+) (?:text|bigint|numeric|timestamptz)\b/g)].map(
        (m) => m[1] as string,
      );
      expect(cols.length, f.name).toBeGreaterThan(2);
      for (const c of cols)
        expect(c, `${f.name}.${c}`).not.toMatch(
          /(^|_)(id|name|email|phone|address|reference|note|reason|snapshot|url|media|token|secret)$/,
        );
    }
    expect(body).not.toMatch(
      /customer_snapshot|shipping_address|reference_claimed|payment_link_url|status_reason|external_|tracking_number|idempotency_key/,
    );
  });
  it("is granted to the worker only", () => {
    expect(
      (
        body.match(/revoke all on function private\.ai_report_[a-z_]+\([a-z ]*\) from public;/g) ??
        []
      ).length,
    ).toBe(fns.length);
    const grants = [
      ...body.matchAll(
        /grant execute on function private\.(ai_report_[a-z_]+)\([a-z ]*\) to ([a-z_, ]+);/g,
      ),
    ];
    expect(grants.map((g) => g[1]).sort()).toEqual(reports.map((r) => r.name).sort());
    for (const g of grants) expect(g[2]).toBe("app_worker");
    expect(body).not.toMatch(/app_api|app_platform|anon|authenticated|service_role/);
  });
  it("the SQL check exists and is in the runner", () => {
    const run = readFileSync(
      new URL("../../../../supabase/tests/run-all.sh", import.meta.url),
      "utf8",
    );
    const test = readFileSync(
      new URL("../../../../supabase/tests/ai_reports.sql", import.meta.url),
      "utf8",
    );
    expect(run).toContain(" ai_reports.sql ");
    expect(test).toContain("private.ai_report_sales(30)");
    expect(test).toContain(
      "select pg_temp.expect_error('select * from private.ai_report_sales(30)', '42501');",
    );
  });
});
