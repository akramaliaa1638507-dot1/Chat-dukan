import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks over migration 36 (phase 33C-1). No database. They fail when the migration is changed in a way that breaks a rule of docs/05 section 7.2.
const sql = readFileSync(
  new URL(
    "../../../../supabase/migrations/20261203120000_ai_action_proposals.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("action proposals migration (33C-1)", () => {
  it("has the eight states and shop scope only", () => {
    expect(sql).toContain(
      "status in ('proposed', 'approved', 'rejected', 'expired', 'executing', 'executed', 'failed', 'cancelled')",
    );
    expect(sql).toContain("check (scope_type = 'shop')");
  });
  it("holds the transition table", () => {
    expect(sql).toContain(
      "old.status = 'proposed'  and new.status in ('approved', 'rejected', 'cancelled', 'expired')",
    );
    expect(sql).toContain(
      "old.status = 'approved'  and new.status in ('executing', 'failed', 'expired')",
    );
    expect(sql).toContain("old.status = 'executing' and new.status in ('executed', 'failed')");
  });
  it("a decision is a person as themselves with ai.approve, before the expiry; the backend does the rest", () => {
    expect(sql).toContain(
      "if v_actor <> 'user' or private.current_user_id() is distinct from new.decided_by then",
    );
    expect(sql).toContain("'ai.approve' = any (v_perms)");
    expect(sql).toContain("if old.expires_at <= now() then");
    expect(sql).toContain("if v_actor not in ('system', 'ai') then");
    expect(sql).toContain("if private.current_actor_type() not in ('system', 'ai') then");
  });
  it("only the state, the reason, the decision and the execution time are writable; nobody deletes; the API never creates", () => {
    expect(sql).toContain(
      "grant update (status, status_reason, decided_by, decided_at) on public.ai_action_proposals to app_api;",
    );
    expect(sql).toContain(
      "grant update (status, status_reason, executed_at) on public.ai_action_proposals to app_worker;",
    );
    expect(sql).toContain("grant select, insert on public.ai_action_proposals to app_worker;");
    expect(sql).toContain("grant select on public.ai_action_proposals to app_api;");
    expect(sql).not.toMatch(/grant [^;]*\bdelete\b[^;]*ai_action_proposals/);
    expect(sql).toContain(
      "revoke all on public.ai_action_proposals from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(sql).toContain("enable row level security");
  });
  it("the tool call points at the proposal, deferred", () => {
    expect(sql).toContain(
      "foreign key (proposal_id) references public.ai_action_proposals (id) on delete set null deferrable initially deferred",
    );
  });
  it("the content never changes after creation", () => {
    for (const c of [
      "new.input <> old.input",
      "new.summary <> old.summary",
      "new.evidence <> old.evidence",
      "new.expires_at <> old.expires_at",
      "new.tool_key <> old.tool_key",
    ])
      expect(sql).toContain(c);
  });
});
