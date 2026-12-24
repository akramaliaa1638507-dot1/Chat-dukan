import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RISK_CLASSES } from "@chatdukan/shared";

// Phase 33A-1: plain text checks over migration 32 (the run and tool call tables). The real checks are in supabase/tests/ai_agent_runs.sql.
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261122150000_ai_agent_runs.sql", import.meta.url),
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
const grantsSection = /-- -+ rights and row security[\s\S]*$/.exec(sql)?.[0] ?? "";

describe("agent runtime records (phase 33A-1)", () => {
  it("both tables are tenant tables with row security and the shop policy, and are registered everywhere", () => {
    for (const t of ["ai_agent_runs", "ai_tool_calls"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security;`);
      expect(sql).toContain(
        `create policy ${t}_backend_all on public.${t} for all to app_api, app_worker`,
      );
      expect(registry).toContain(`{ name: "public.${t}", kind: "tenant", clientRead: false }`);
      expect(suite).toContain(`('public.${t}', 'tenant', false)`);
      expect(dataMap).toContain(`table: "public.${t}"`);
    }
    expect(
      grantsSection.match(/scope_type = 'shop' and shop_id = private\.current_shop_id\(\)/g),
    ).toHaveLength(4);
    expect(runAll).toContain("ai_agent_runs.sql");
  });
  it("nobody may delete, tool calls are append only, and the API only reads", () => {
    expect(grantsSection).not.toMatch(/grant[^;]*\bdelete\b/i);
    expect(grantsSection).toContain("grant select, insert on public.ai_tool_calls to app_worker;");
    expect(grantsSection).toContain("grant select on public.ai_tool_calls to app_api;");
    expect(grantsSection).toContain("grant select on public.ai_agent_runs to app_api;");
    expect(grantsSection).not.toMatch(/grant[^;]*update[^;]*ai_tool_calls/i);
    expect(grantsSection).toMatch(
      /grant update \(status, end_reason, steps, tool_calls, input_tokens, output_tokens, cost_micros, attempts, last_attempt_at, ended_at\) on public\.ai_agent_runs to app_worker;/,
    );
    expect(grantsSection).not.toMatch(/grant[^;]*\bto\b[^;]*(anon|authenticated|app_platform_ai)/i);
  });
  it("only the backend writes (a job or an agent run, never a user), and a finished run never changes", () => {
    expect(sql.match(/current_actor_type\(\) not in \('system', 'ai'\)/g)).toHaveLength(3);
    expect(sql).not.toMatch(/'user'/);
    expect(sql).toContain("a finished agent run never changes");
    expect(sql).toContain("a finished agent run takes no more tool calls");
    expect(sql).toContain("v_status <> 'active'");
  });
  it("one trigger starts one run, one thread has one running run, one tool call key is used once, calls are numbered", () => {
    expect(sql).toContain(
      "create unique index ai_agent_runs_trigger_key on public.ai_agent_runs (agent_id, trigger_type, trigger_ref) where trigger_ref is not null;",
    );
    expect(sql).toContain(
      "(agent_id, thread_key) where status = 'running' and thread_key is not null;",
    );
    expect(sql).toContain(
      "constraint ai_tool_calls_idempotency unique (agent_id, idempotency_key)",
    );
    expect(sql).toContain("constraint ai_tool_calls_run_seq unique (run_id, seq)");
    expect(sql).toContain("new.seq <> v_last + 1");
  });
  it("a run cannot start another run: no parent column", () => {
    const runs = /create table public\.ai_agent_runs \([\s\S]*?\n\);/.exec(sql)?.[0] ?? "";
    expect(runs.length).toBeGreaterThan(500);
    expect(runs).not.toMatch(/parent|caused_by|spawned/i);
  });
  it("the risk classes in the table are the registered ones, without forbidden", () => {
    const list = /risk_class in \(([^)]*)\)/.exec(sql)?.[1] ?? "";
    const inTable = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(inTable).toEqual(RISK_CLASSES.filter((r) => r !== "forbidden"));
  });
  it("no text column for prompts or answers", () => {
    const code = sql
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\b(prompt|completion|answer|message_text|content)\b\s+(text|jsonb)/i);
    expect(sql).toContain("input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$')");
    expect(sql).toContain("pg_column_size(input_redacted) <= 4096");
  });
});
