import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 141 (old name 39B part 11): text checks over migration 57, the follow-up tasks of the merchant AI. They fail when a role can insert, edit or delete tasks by hand, when a person can reopen or edit one, when the model
// can name a shop, a status or the cap, when the function is open to a role that is not the worker, or when the table is not registered for isolation and privacy. The SQL itself is tested in supabase/tests/followup_tasks.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261220120000_followup_tasks.sql");
const body = sql.replace(/^--.*$/gm, "");

describe("migration 57: follow-up tasks", () => {
  it("no role inserts or deletes by hand; the backend may read and finish; the worker reads and deletes only inside a privacy request", () => {
    expect(body).toContain("grant select on public.followup_tasks to app_api;");
    expect(body).toContain(
      "grant update (status, done_at, done_by) on public.followup_tasks to app_api;",
    );
    expect(body).toContain("grant select, delete on public.followup_tasks to app_worker;");
    expect(body).not.toMatch(/grant [a-z, ]*insert[a-z, ]* on public\.followup_tasks/);
    expect(body).not.toMatch(/create policy [a-z_]+ on public\.followup_tasks for (insert|all)/);
    const worker = [
      ...body.matchAll(
        /create policy (\w+) on public\.followup_tasks for (\w+) to app_worker\s+using \(([^;]*)\);/g,
      ),
    ];
    expect(worker.map((m) => m[2]).sort()).toEqual(["delete", "select"]);
    for (const m of worker)
      expect(m[3], m[1]).toContain("current_setting('app.privacy_request', true) = 'on'");
    expect(body).toContain(
      "create policy followup_tasks_api_read on public.followup_tasks for select to app_api using (shop_id = private.current_shop_id());",
    );
  });
  it("a person can only move an open task to done: the policy allows nothing else and only three columns are updatable", () => {
    const done = body.match(
      /create policy followup_tasks_api_done on public\.followup_tasks for update to app_api\s+using \(([^;]*?)\)\s+with check \(([^;]*?)\);/,
    );
    expect(done?.[1]).toBe("shop_id = private.current_shop_id() and status = 'open'");
    expect(done?.[2]).toBe("shop_id = private.current_shop_id() and status = 'done'");
    expect((body.match(/for update to/g) ?? []).length).toBe(1);
    expect(body).toContain(
      "constraint followup_tasks_done_matches_status check ((status = 'done') = (done_at is not null))",
    );
  });
  it("the one function is a definer function with an empty search path, granted to the worker only, and asks the AI guard first", () => {
    const fns = [
      ...body.matchAll(
        /create function private\.(ai_[a-z_]+)\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g,
      ),
    ];
    expect(fns.map((m) => m[1])).toEqual(["ai_create_followup"]);
    expect(fns[0]?.[2]).toBe(
      "p_conversation_id uuid, p_title text, p_due_at timestamptz, p_max_per_day integer, p_agent_id uuid, p_run_id uuid",
    );
    expect(fns[0]?.[3]).toMatch(/private\.ai_report_shop\(1\)/);
    expect((body.match(/security definer/g) ?? []).length).toBe(1);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(1);
    expect(body).toContain(
      "revoke all on function private.ai_create_followup(uuid, text, timestamptz, integer, uuid, uuid) from public;",
    );
    expect(body).toContain(
      "grant execute on function private.ai_create_followup(uuid, text, timestamptz, integer, uuid, uuid) to app_worker;",
    );
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(body).not.toMatch(/p_shop|p_status|p_done/);
  });
  it("the cap and the 20 open tasks are counted inside the function; a repeat is one task; the due time is bounded", () => {
    expect(body).toMatch(
      /count\(\*\) from public\.followup_tasks t where t\.shop_id = v_shop and t\.created_at >= now\(\) - interval '1 day'\) >= p_max_per_day/,
    );
    expect(body).toMatch(/t\.conversation_id = p_conversation_id and t\.status = 'open'\) >= 20/);
    expect(body).toContain(
      "create unique index followup_tasks_one_per_run_title on public.followup_tasks (run_id, conversation_id, md5(title));",
    );
    expect(body).toContain(
      "p_due_at < now() - interval '5 minutes' or p_due_at > now() + interval '366 days'",
    );
  });
  it("the table cannot hold a wrong shape and the function sends and changes nothing else", () => {
    expect(body).toContain(
      "foreign key (shop_id, conversation_id) references public.conversations (shop_id, id) on delete cascade",
    );
    expect(body).toContain("check (char_length(btrim(title)) between 1 and 200)");
    expect(body).toMatch(/conversation_id uuid not null/);
    expect(body).not.toMatch(
      /\b(insert into|update|delete from)\s+public\.(conversations|messages|outbox|customers|orders|payments|refunds|inventory_levels)/i,
    );
    expect(body).not.toMatch(/outbox|notify|pg_notify|ai_mode/i);
  });
  it("the table is registered for isolation and for privacy with a handler, and the SQL check is in the runner", () => {
    expect(read("../../isolation/registry.ts")).toContain(
      '{ name: "public.followup_tasks", kind: "tenant", clientRead: false }',
    );
    expect(read("../privacy/data-map.ts")).toContain(
      '{ table: "public.followup_tasks", subject: "customer", personal: ["title"], handlerId: "followup_tasks", erase: "handler"',
    );
    expect(read("../privacy/index.ts")).toContain(
      "privacyHandlers.register(followupTasksHandler);",
    );
    expect(read("../../../../supabase/tests/run-all.sh")).toContain(" followup_tasks.sql ");
    expect(read("../../../../supabase/tests/isolation_suite.sql")).toContain(
      "('public.followup_tasks', 'tenant', false),",
    );
  });
  it("the worker registers the tool, and since phase 142 it is grantable with its daily limit (shared catalog)", () => {
    expect(read("../../worker.ts")).toContain("registerFollowupTools(toolRegistry);");
    const contract = read("../../../../shared/src/ai-setup/api.ts");
    expect(contract).toContain(
      '{ key: "followup.create", risk_class: "bounded_write", required_permission: "conversations.read" }',
    );
    expect(contract).toContain('"followup.create": ["max_followups_per_day"]');
  });
});
