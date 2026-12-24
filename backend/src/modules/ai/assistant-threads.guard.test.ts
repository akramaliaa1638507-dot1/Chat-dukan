import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33B-1: plain text checks over migration 33 (assistant threads and messages) and over the code that touches them.
// The real checks are in supabase/tests/ai_assistant_threads.sql.
const sql = readFileSync(
  new URL(
    "../../../../supabase/migrations/20261130120000_ai_assistant_threads.sql",
    import.meta.url,
  ),
  "utf8",
);
const registry = readFileSync(new URL("../../isolation/registry.ts", import.meta.url), "utf8");
const suite = readFileSync(
  new URL("../../../../supabase/tests/isolation_suite.sql", import.meta.url),
  "utf8",
);
const dataMap = readFileSync(new URL("../privacy/data-map.ts", import.meta.url), "utf8");
const runAll = readFileSync(
  new URL("../../../../supabase/tests/run-all.sh", import.meta.url),
  "utf8",
);
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const code = sql
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("--"))
  .join("\n");
const grantsSection = /-- -+ rights and row security[\s\S]*$/.exec(sql)?.[0] ?? "";
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));

describe("assistant threads (phase 33B-1)", () => {
  it("both tables are tenant tables with row security, registered everywhere, and the SQL check is in run-all", () => {
    for (const t of ["ai_assistant_threads", "ai_assistant_messages"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security;`);
      expect(registry).toContain(`{ name: "public.${t}", kind: "tenant", clientRead: false }`);
      expect(suite).toContain(`('public.${t}', 'tenant', false)`);
      expect(dataMap).toContain(`table: "public.${t}"`);
    }
    expect(runAll).toContain("ai_assistant_threads.sql");
  });
  it("a thread is private to its owner for the API, and the worker only reads threads", () => {
    expect(grantsSection).toContain(
      "create policy ai_assistant_threads_owner on public.ai_assistant_threads for all to app_api",
    );
    expect(grantsSection.match(/user_id = private\.current_user_id\(\)/g)).toHaveLength(4);
    expect(grantsSection).toContain(
      "create policy ai_assistant_threads_worker_read on public.ai_assistant_threads for select to app_worker",
    );
    expect(grantsSection).toContain("grant select on public.ai_assistant_threads to app_worker;");
    expect(grantsSection).not.toMatch(
      /grant[^;]*(insert|update|delete)[^;]*ai_assistant_threads to app_worker/i,
    );
  });
  it("messages are append only, nobody updates or deletes them, and a thread's identity never changes", () => {
    expect(grantsSection).toContain(
      "grant select, insert on public.ai_assistant_messages to app_api;",
    );
    expect(grantsSection).toContain(
      "grant select, insert on public.ai_assistant_messages to app_worker;",
    );
    expect(grantsSection).not.toMatch(/grant[^;]*(update|delete)[^;]*ai_assistant_messages/i);
    expect(grantsSection).toContain(
      "grant update (title, status) on public.ai_assistant_threads to app_api;",
    );
    expect(grantsSection).not.toMatch(/grant[^;]*\bto\b[^;]*(anon|authenticated|app_platform_ai)/i);
  });
  it("a user message is written by its owner, an answer only by the backend, never the other way round", () => {
    expect(sql).toContain(
      "private.current_actor_type() <> 'user' or private.current_user_id() is distinct from v_owner",
    );
    expect(sql).toContain("elsif private.current_actor_type() not in ('system', 'ai') then");
    expect(sql).toContain(
      "private.current_actor_type() <> 'user' or private.current_user_id() is distinct from new.user_id",
    );
    expect(sql.match(/'ai\.use' = any \(v_perms\)/g)).toHaveLength(2);
    expect(sql).toContain("v_kind <> 'merchant_assistant' or v_shop is distinct from new.shop_id");
    expect(sql).toContain("v_status <> 'open'");
    expect(sql).toContain("new.seq <> v_last + 1");
  });
  it("a repeated send is one message, a run answers once, and an answer carries its run only", () => {
    expect(sql).toContain(
      "constraint ai_assistant_messages_client_key unique (thread_id, client_key)",
    );
    expect(sql).toContain("constraint ai_assistant_messages_thread_seq unique (thread_id, seq)");
    expect(sql).toContain(
      "create unique index ai_assistant_messages_one_answer_per_run on public.ai_assistant_messages (run_id) where run_id is not null;",
    );
    expect(sql).toContain(
      "constraint ai_assistant_messages_run_only_assistant check (run_id is null or role = 'assistant')",
    );
    expect(sql).toContain(
      "constraint ai_assistant_messages_key_only_user check (client_key is null or role = 'user')",
    );
  });
  it("member_permissions is security definer with an empty search path, answers only for a given shop and person, and no client may call it", () => {
    const fn = /create function private\.member_permissions[\s\S]*?\$\$;/.exec(code)?.[0] ?? "";
    expect(fn).toContain("security definer");
    expect(fn).toContain("set search_path = ''");
    expect(fn).toContain("m.status = 'active'");
    expect(sql).toContain(
      "revoke all on function private.member_permissions(uuid, uuid) from public;",
    );
    expect(sql).toContain(
      "grant execute on function private.member_permissions(uuid, uuid) to app_api, app_worker;",
    );
    expect(sql).not.toMatch(/member_permissions[^;]*(anon|authenticated)/);
  });
  it("text only: no file, media or json column, and a message is at most 4000 characters", () => {
    expect(code).not.toMatch(
      /\b(media|file|attachment|payload|content)\b[a-z_]*\s+(text|jsonb|uuid|bytea)/i,
    );
    expect(sql).toContain("text text not null check (char_length(text) between 1 and 4000)");
  });
});

describe("the code around the threads (phase 33B-1)", () => {
  it("the store only reads, plus the one insert of an answer: no update, no delete, no run start", () => {
    const store = read("./runtime/assistant-store.ts");
    expect(store).not.toMatch(/\b(update|delete)\b\s+(public|from)/i);
    expect(store.match(/insert into public\./g)).toHaveLength(1);
    expect(store).toContain("insert into public.ai_assistant_messages");
    expect(store).not.toMatch(/ai_agent_runs|startAgentRun|enqueue|outbox/);
    expect(store).toContain("'assistant'");
  });
  it("prepare and finish only use the store, never write the person's side of a thread or start a run", () => {
    for (const f of ["./runtime/merchant-prepare.ts", "./runtime/merchant-finish.ts"]) {
      const src = read(f);
      expect(src).not.toMatch(/startAgentRun|enqueueAgentRun|\.query\(|process\.env|fetch\(/);
    }
    expect(read("./runtime/merchant-prepare.ts")).not.toMatch(/\.append\(|insert/i);
    expect(read("./runtime/merchant-prepare.ts")).toContain('permissions.includes("ai.use")');
    // Phase 33B-2: two backend lines at most: the rules, and the shop context from the provider (never text of a person).
    expect([...read("./runtime/merchant-prepare.ts").matchAll(/role: "system"/g)]).toHaveLength(2);
    expect(read("./runtime/merchant-prepare.ts")).toContain(
      "await deps.context.build(q, run.shopId, permissions)",
    );
    expect(read("./runtime/merchant-finish.ts")).toContain("deps.assistant.append(");
  });
  it("the worker gives the handler the store and still no model, prompt or prepare of its own", () => {
    const worker = readFileSync(new URL("../../worker.ts", import.meta.url), "utf8");
    const reg = worker.split("\n").find((l) => l.includes("pgAgentRunHandler(")) ?? "";
    expect(reg).toContain(
      "merchantAssistant: { store: pgAssistantStore, context: createShopContextProvider(",
    );
    expect(reg).not.toMatch(/\bmodel:|\bprepare:|\bonFinished:/);
    expect(worker).not.toMatch(/startAgentRun/);
  });
});
