import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MEMORY_EMAIL,
  MEMORY_LIMITS,
  MEMORY_LONG_NUMBER,
  MEMORY_NUMBER_SEPARATORS,
  MEMORY_SECRET,
} from "@chatdukan/shared";

// Text checks, no database. They fail when the memory API or migration 35 is changed in a way that breaks a rule of docs/05 sections 7.1j and 10.
const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
const service = read("./service.ts");
const repo = read("./repo.ts");
const route = read("../../../routes/ai-memory.ts");
const migration = read("../../../../../supabase/migrations/20261201130000_ai_memory_items.sql");

describe("memory guards", () => {
  it("every statement of the repo names the shop", () => {
    const statements = [
      ...repo.matchAll(
        /(select \$\{COLUMNS\} from|update|delete from|insert into) public\.ai_memory_items[^`]*`/g,
      ),
    ].map((m) => m[0]);
    expect(statements).toHaveLength(5);
    for (const s of statements) expect(s).toMatch(/shop_id/);
    expect(repo.match(/shop_id = \$\d/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });
  it("the repo changes only kind, content and expiry, and never touches another table", () => {
    const update = repo.match(/update public\.ai_memory_items[\s\S]*?where/)?.[0] ?? "";
    expect(update).toMatch(/set kind = .*\n\s+content = .*\n\s+expires_at = /);
    expect(update).not.toMatch(/shop_id =|created_by|source/);
    expect(repo).not.toMatch(
      /public\.(customers|messages|conversations|ai_runs|ai_agent_runs|ai_assistant)/,
    );
  });
  it("every write of the service writes an audit row without the text", () => {
    expect(service.match(/writeAudit\(/g)?.length).toBe(3);
    expect(service).toContain('"ai.memory.add"');
    expect(service).toContain('"ai.memory.update"');
    expect(service).toContain('"ai.memory.delete"');
    expect(service).not.toMatch(/(before|after): \{[^}]*content:/);
  });
  it("the service takes the person from its arguments and the shop from the verified membership, never from the body, and never calls the AI", () => {
    expect(service).not.toMatch(/body\.(user_id|shop_id|userId|shopId|created_by)/);
    expect(service).not.toMatch(/gateway|callPrompt|startAgentRun|agent_runs|outbox/);
  });
  it("reading needs ai.use, every write needs ai.manage, and no route is open to the AI", () => {
    const routes = [
      ...route.matchAll(
        /router\.(get|post|patch|delete)\(\s*"([^"]*)",\s*requireShop\(identity, "([^"]*)"\)/g,
      ),
    ];
    expect(routes).toHaveLength(4);
    for (const r of routes) expect(r[3]).toBe(r[1] === "get" ? "ai.use" : "ai.manage");
    expect(route).not.toMatch(/req\.(body|query)\.(user|shop|agent)/);
  });
  it("migration 35 is shop scope, human source only, hard delete, three column update right, no insert or update for the worker", () => {
    expect(migration).toContain("check (scope_type = 'shop')");
    expect(migration).toContain("check (source = 'human')");
    expect(migration).not.toContain("deleted_at");
    expect(migration).toContain(
      "grant update (kind, content, expires_at) on public.ai_memory_items to app_api;",
    );
    expect(migration).toContain("grant select on public.ai_memory_items to app_worker;");
    expect(migration).not.toMatch(
      /to app_worker;[\s\S]*grant (insert|update|delete)[^;]*to app_worker/,
    );
    expect(migration).toContain(
      "revoke all on public.ai_memory_items from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(migration).toContain("enable row level security");
    expect(migration).toContain("'ai.manage' = any");
  });
  it("the three pattern rules of the database are the same as the shared rules", () => {
    expect(migration).toContain("'[^[:space:]@]+@[^[:space:]@]+\\.[A-Za-z]{2,}'");
    expect(MEMORY_EMAIL.source).toBe("[^\\s@]+@[^\\s@]+\\.[A-Za-z]{2,}");
    expect(migration).toContain(
      "regexp_replace(content, '[-. ()+]', '', 'g') !~ '[0-9٠-٩۰-۹]{9,}'",
    );
    expect(MEMORY_NUMBER_SEPARATORS.source).toBe("[-. ()+]");
    expect(MEMORY_LONG_NUMBER.source).toBe("[0-9٠-٩۰-۹]{9,}");
    expect(migration).toContain("content !~ '[A-Za-z0-9_-]{32,}'");
    expect(MEMORY_SECRET.source).toBe("[A-Za-z0-9_-]{32,}");
  });
  it("the limits of the database are the limits of the shared rules", () => {
    expect(migration).toContain(
      `char_length(content) between ${MEMORY_LIMITS.minTextLength} and ${MEMORY_LIMITS.maxTextLength}`,
    );
    expect(migration).toContain(`if v_live >= ${MEMORY_LIMITS.maxItems} then`);
    expect(migration).toContain(`interval '${MEMORY_LIMITS.defaultMonths} months'`);
  });
});
