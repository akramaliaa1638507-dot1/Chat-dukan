import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 137 (old name 39B part 8): text checks over migration 55, the assistant asking for a person. They fail when the function can send or close anything, when the model can name a status, a mode,
// a shop or the cap, when it is open to a role that is not the worker, or when the assistant could turn itself back on. The SQL itself is tested in supabase/tests/ai_request_human.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261218120000_ai_request_human.sql");
const body = sql.replace(/^--.*$/gm, "");

describe("migration 55: the assistant asks for a person", () => {
  it("adds the kind of a note and changes no right or policy of the table", () => {
    expect(body).toContain(
      "alter table public.ai_notes add column kind text not null default 'note' check (kind in ('note', 'handoff'));",
    );
    expect(body).not.toMatch(/\bgrant\b[^;]*\bon public\.ai_notes/);
    expect(body).not.toMatch(/create policy/);
  });
  it("the handoff function is a definer function with an empty search path, granted to the worker only, and asks the AI guard first", () => {
    const fn = body.match(
      /create function private\.ai_request_human\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/,
    );
    expect(fn?.[1]).toBe(
      "p_conversation_id uuid, p_reason text, p_max_per_day integer, p_agent_id uuid, p_run_id uuid",
    );
    expect(fn?.[2]).toMatch(/private\.ai_report_shop\(1\)/);
    expect((body.match(/security definer/g) ?? []).length).toBe(2);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(2);
    expect(body).toContain(
      "revoke all on function private.ai_request_human(uuid, text, integer, uuid, uuid) from public;",
    );
    expect(body).toContain(
      "grant execute on function private.ai_request_human(uuid, text, integer, uuid, uuid) to app_worker;",
    );
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(body).not.toMatch(/p_shop|p_status|p_mode/);
  });
  it("it moves the conversation only to needs-a-person and human-answering; it never turns the assistant on, closes, assigns or sends", () => {
    const updates = [...body.matchAll(/update public\.(\w+) set ([^;]*);/g)];
    expect(updates).toHaveLength(1);
    expect(updates[0]?.[1]).toBe("conversations");
    expect(updates[0]?.[2]).toContain("status = 'pending_merchant', ai_mode = 'human'");
    expect(updates[0]?.[2]).not.toMatch(/ai_mode = '(on|paused)'|status = '(open|closed)'/);
    expect(body).not.toMatch(/assigned_membership_id|closed_at/);
    expect(body).not.toMatch(
      /\b(insert into|delete from)\s+public\.(messages|outbox|conversations)/i,
    );
    expect(body).not.toMatch(/outbox|notify|pg_notify/i);
    expect(body).toContain("raise exception 'the conversation is closed' using errcode = 'CD139'");
  });
  it("the cap is counted inside the function over handoffs only; the note function now counts plain notes only", () => {
    expect(body).toMatch(
      /n\.kind = 'handoff' and n\.created_at >= now\(\) - interval '1 day'\) >= p_max_per_day/,
    );
    expect(body).toMatch(
      /n\.kind = 'note' and n\.created_at >= now\(\) - interval '1 day'\) >= p_max_per_day/,
    );
  });
  it("the tool is registered by the worker, grantable with its count limit, and its SQL check is in the runner", () => {
    expect(read("../../worker.ts")).toContain("registerConversationHandoffTools(toolRegistry);");
    expect(read("../../../../supabase/tests/run-all.sh")).toContain(" ai_request_human.sql ");
    const contract = read("../../../../shared/src/ai-setup/api.ts");
    expect(contract).toContain(
      '{ key: "conversation.request_human", risk_class: "bounded_write", required_permission: "messages.send" }',
    );
    expect(contract).toContain('"conversation.request_human": ["max_handoffs_per_day"]');
  });
});
