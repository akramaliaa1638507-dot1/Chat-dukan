import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 155: text checks over docs/runbooks. The runbooks are prose, so these only keep them honest: every runbook is in the index and has the same sections, every file it cites exists,
// and the database functions, routes and settings it tells a person to use still exist in the code. A renamed route or setting fails here instead of failing at 3 a.m.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const dir = resolve(root, "docs/runbooks");
const numbered = readdirSync(dir)
  .filter((f) => /^\d\d-.*\.md$/.test(f))
  .sort();
const migrations = readdirSync(resolve(root, "supabase/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => read(`supabase/migrations/${f}`))
  .join("\n");

describe("runbooks (phase 155)", () => {
  it("there are the 14 runbooks (docs/03 section 10 item 7, the AI ones, the phone app release), plus incident response, all in the index", () => {
    expect(numbered).toHaveLength(14);
    const index = read("docs/runbooks/README.md");
    for (const f of [...numbered, "incident-response.md", "drill-log.md"])
      expect(index, f).toContain(`\`${f}\``);
  });
  it("every runbook has the same sections and says it was not tried", () => {
    for (const f of numbered) {
      const t = read(`docs/runbooks/${f}`);
      expect(t, f).toMatch(/^Status: .*not tried/im);
      for (const h of [
        "## Signs",
        "## First 5 minutes",
        "## Diagnose",
        "## Fix",
        "## Verify",
        "## After",
        "## Gaps",
      ])
        expect(t, `${f} ${h}`).toContain(h);
    }
  });
  it("every file the runbooks cite exists", () => {
    for (const f of [...numbered, "README.md", "incident-response.md"]) {
      const cited = [
        ...read(`docs/runbooks/${f}`).matchAll(
          /`((?:backend|shared|supabase|scripts|docs|loadtests)\/[A-Za-z0-9_./-]+)`/g,
        ),
      ]
        .map((m) => m[1] as string)
        .filter((p) => !p.endsWith("/"));
      for (const p of cited) expect(existsSync(resolve(root, p)), `${f} cites ${p}`).toBe(true);
    }
  });
  it("the database functions and tables named in the runbooks exist in the migrations", () => {
    for (const fn of ["list_dead_letters", "replay_dead_letter", "queue_stats"])
      expect(migrations, fn).toMatch(new RegExp(`create function private\\.${fn}\\b`));
    for (const t of [
      "public.ai_kill_switches",
      "public.ai_agent_runs",
      "public.audit_logs",
      "public.payments",
      "public.shops",
      "private.webhook_events",
    ])
      expect(migrations, t).toContain(`create table ${t} `);
    const all = Object.values(
      Object.fromEntries(numbered.map((f) => [f, read(`docs/runbooks/${f}`)])),
    ).join("\n");
    expect(all).toContain("private.list_dead_letters(50, null)");
    expect(all).toContain("private.replay_dead_letter(");
  });
  it("the routes the runbooks tell a person to call are mounted", () => {
    const app = read("backend/src/app.ts");
    for (const m of [
      "/shops/:shopId/ai/limits",
      "/shops/:shopId/ai/prompts",
      "/admin/company-ai",
      "/admin/feature-flags",
    ])
      expect(app, m).toContain(m);
    const limits = read("backend/src/routes/ai-limits.ts");
    for (const r of ['"/usage"', '"/budgets"', '"/kill-switches"']) expect(limits, r).toContain(r);
    const prompts = read("backend/src/routes/ai-prompts.ts");
    for (const r of ['"/:id/activate"', '"/:id/retire"']) expect(prompts, r).toContain(r);
    expect(read("backend/src/routes/admin-company-ai.ts")).toContain('"/costs/:id/correct"');
  });
  it("the settings the runbooks name exist, and the AI limits they quote are the defaults of the code", () => {
    const config = read("backend/src/config.ts");
    for (const s of [
      "AI_DISABLED_SCOPES",
      "TRUST_PROXY_HOPS",
      "WORKER_DISPATCH_INTERVAL_MS",
      "AI_SHOP_CALLS_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(120)",
      "AI_CONVERSATION_CALLS_PER_HOUR: z.coerce.number().int().min(1).max(100_000).default(40)",
    ])
      expect(config, s).toContain(s);
    expect(read("backend/src/secrets/keyring.ts")).toContain("SECRETS_ACTIVE_KEY");
    expect(read("backend/src/server.ts")).toContain(
      "WEBHOOK_SECRET_WHATSAPP is not set: every WhatsApp event is refused",
    );
  });
});
