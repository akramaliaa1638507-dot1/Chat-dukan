import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTES, TABLES } from "../../isolation/registry.js";

/** Plain text checks over the files of phase 22D. They fail when somebody weakens a rule without saying so. */
const src = new URL("../../", import.meta.url);
const root = new URL("../../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, src), "utf8");
const own = readdirSync(new URL("modules/whatsapp-templates/", src)).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
);

describe("whatsapp templates (phase 22D)", () => {
  it("the five routes are in the isolation registry with the right permissions", () => {
    const mine = ROUTES.filter((r) => r.file === "whatsapp-templates.ts")
      .map((r) => `${r.method} ${r.path} ${r.permission}`)
      .sort();
    expect(mine).toEqual([
      "GET /templates integrations.manage",
      "GET /templates/approved messages.send",
      "POST /conversations/:conversationId/template messages.send",
      "POST /templates integrations.manage",
      "POST /templates/sync integrations.manage",
    ]);
    const route = read("routes/whatsapp-templates.ts");
    expect(route.match(/requireShop\(identity, "integrations\.manage"\)/g)).toHaveLength(3);
    expect(route.match(/requireShop\(identity, "messages\.send"\)/g)).toHaveLength(2);
  });

  it("the table is in the isolation registry and in the SQL suite, as a tenant table", () => {
    expect(TABLES.find((t) => t.name === "public.whatsapp_templates")).toMatchObject({
      kind: "tenant",
      clientRead: false,
    });
    expect(readFileSync(new URL("supabase/tests/isolation_suite.sql", root), "utf8")).toContain(
      "('public.whatsapp_templates', 'tenant', false)",
    );
  });

  it("the token is never logged, audited or returned, and the audit holds labels only", () => {
    for (const f of own)
      expect(read(`modules/whatsapp-templates/${f}`), f).not.toMatch(/console\.|logger\.|\.log\(/);
    const service = read("modules/whatsapp-templates/service.ts");
    expect(service).toContain(
      "after: { name: body.name, language: body.language_code, category: body.category }",
    );
    expect(service.match(/credentials\.get\(/g)).toHaveLength(1);
  });

  it("an unknown Meta status never becomes approved", () => {
    const map = read("modules/whatsapp-templates/map.ts");
    expect(map).toMatch(/default:\s*return "pending"/);
    expect(map.match(/return "approved"/g)).toHaveLength(1);
  });

  it("a template is sent only when approved, to the same number, with the right number of values", () => {
    const s = read("modules/conversations/service.ts");
    expect(s).toContain('t.status !== "approved"');
    expect(s).toContain("t.integration_account_id !== conv.integration_account_id");
    expect(s).toContain("body.params.length !== n");
    expect(read("modules/whatsapp/send.ts")).toContain('job.template_status !== "approved"');
  });

  it("migration 22 gives the worker read access only, the API no delete, and ties the template columns together", () => {
    const sql = readFileSync(
      new URL("supabase/migrations/20261119120000_whatsapp_templates.sql", root),
      "utf8",
    );
    expect(sql).toContain("grant select on public.whatsapp_templates to app_worker;");
    expect(sql).toContain("grant select, insert, update on public.whatsapp_templates to app_api;");
    expect(sql.replace(/^--.*$/gm, "")).not.toMatch(/grant[^;]*delete[^;]*whatsapp_templates/); // comments left out: the header mentions "grant" and "deletes"
    expect(sql).toContain("(template_id is null) = (template_params is null)");
  });
});
