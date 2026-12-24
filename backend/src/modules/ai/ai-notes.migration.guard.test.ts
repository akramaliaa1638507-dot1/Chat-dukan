import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 134 (old name 39B part 5): text checks over migration 54, the internal notes of the merchant AI. They fail when the table can be written by hand, when the model can name a shop or the cap,
// when the function is open to a role that is not the worker, or when the table is not registered for isolation and privacy. The SQL itself is tested in supabase/tests/ai_notes.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261217120000_ai_notes.sql");
const body = sql.replace(/^--.*$/gm, "");

describe("migration 54: AI notes", () => {
  it("no application role can insert or update the table; the worker may read and delete only inside a privacy request; the backend may only read", () => {
    expect(body).toContain("grant select on public.ai_notes to app_api;");
    expect(body).toContain("grant select, delete on public.ai_notes to app_worker;");
    expect(body).not.toMatch(/grant [a-z, ]*(insert|update)[a-z, ]* on public\.ai_notes/);
    expect(body).not.toMatch(/create policy [a-z_]+ on public\.ai_notes for (insert|update|all)/);
    const worker = [
      ...body.matchAll(
        /create policy (\w+) on public\.ai_notes for (\w+) to app_worker\s+using \(([^;]*)\);/g,
      ),
    ];
    expect(worker.map((m) => m[2]).sort()).toEqual(["delete", "select"]);
    for (const m of worker)
      expect(m[3], m[1]).toContain("current_setting('app.privacy_request', true) = 'on'");
    expect(body).toContain(
      "create policy ai_notes_api_read on public.ai_notes for select to app_api using (shop_id = private.current_shop_id());",
    );
  });
  it("the one function is a definer function with an empty search path, granted to the worker only, and asks the AI guard first", () => {
    const fns = [
      ...body.matchAll(
        /create function private\.(ai_[a-z_]+)\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g,
      ),
    ];
    expect(fns.map((m) => m[1])).toEqual(["ai_add_note"]);
    expect(fns[0]?.[3]).toMatch(/private\.ai_report_shop\(1\)/);
    expect((body.match(/security definer/g) ?? []).length).toBe(1);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(1);
    expect(body).toContain(
      "revoke all on function private.ai_add_note(uuid, text, integer, uuid, uuid) from public;",
    );
    expect(body).toContain(
      "grant execute on function private.ai_add_note(uuid, text, integer, uuid, uuid) to app_worker;",
    );
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(1);
  });
  it("the shop comes from the run, never from the caller; the cap is counted inside the function; a repeat is one note", () => {
    expect(body).toContain(
      "create function private.ai_add_note(p_conversation_id uuid, p_text text, p_max_per_day integer, p_agent_id uuid, p_run_id uuid)",
    );
    expect(body).not.toMatch(/p_shop/);
    expect(body).toMatch(
      /count\(\*\) from public\.ai_notes n where n\.shop_id = v_shop and n\.created_at >= now\(\) - interval '1 day'\) >= p_max_per_day/,
    );
    expect(body).toContain(
      "create unique index ai_notes_one_per_run_text on public.ai_notes (run_id, conversation_id, md5(text));",
    );
  });
  it("the table cannot hold a wrong shape: a conversation of the same shop, a short text", () => {
    expect(body).toContain(
      "foreign key (shop_id, conversation_id) references public.conversations (shop_id, id) on delete cascade",
    );
    expect(body).toContain("char_length(text) between 1 and 1000");
    expect(body).toMatch(/conversation_id uuid not null/);
  });
  it("sends nothing and changes no conversation, message, status or AI mode", () => {
    expect(body).not.toMatch(
      /\b(insert into|update|delete from)\s+public\.(conversations|messages|outbox|customers|orders|payments|refunds)/i,
    );
    expect(body).not.toMatch(/outbox|notify|pg_notify|ai_mode/i);
  });
  it("the table is registered for isolation and for privacy with a handler, and the SQL check is in the runner", () => {
    expect(read("../../isolation/registry.ts")).toContain(
      '{ name: "public.ai_notes", kind: "tenant", clientRead: false }',
    );
    const map = read("../privacy/data-map.ts");
    expect(map).toContain(
      '{ table: "public.ai_notes", subject: "customer", personal: ["text"], handlerId: "ai_notes", erase: "handler"',
    );
    expect(read("../privacy/index.ts")).toContain("privacyHandlers.register(aiNotesHandler);");
    expect(read("../../../../supabase/tests/run-all.sh")).toContain(" ai_notes.sql ");
    expect(read("../../../../supabase/tests/isolation_suite.sql")).toContain(
      "('public.ai_notes', 'tenant', false),",
    );
  });
  it("the worker registers the tool, and since phase 135 it is grantable with its count limit (shared catalog)", () => {
    expect(read("../../worker.ts")).toContain("registerConversationNoteTools(toolRegistry);");
    const contract = read("../../../../shared/src/ai-setup/api.ts");
    expect(contract).toContain(
      '{ key: "conversation.note_add", risk_class: "bounded_write", required_permission: "conversations.read" }',
    );
    expect(contract).toContain('"conversation.note_add": ["max_notes_per_day"]');
  });
});
