import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Text checks, no database. They fail when the assistant API or the start job is changed in a way that breaks a rule of docs/05 section 7.1h.
const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
const service = read("./service.ts");
const repo = read("./repo.ts");
const start = read("./start.ts");
const route = read("../../../routes/ai-assistant.ts");
const worker = read("../../../worker.ts");
const migration = read("../../../../../supabase/migrations/20261201120000_ai_shop_context.sql");

describe("assistant API guards", () => {
  it("every statement of the repo names the shop, and the person where a thread is read or changed", () => {
    const reads = [...repo.matchAll(/\$\{THREAD_SELECT\} where[^`]*`/g)].map((m) => m[0]);
    expect(reads.length).toBeGreaterThanOrEqual(2);
    for (const r of reads) expect(r).toMatch(/t\.shop_id = \$\d/);
    for (const m of repo.matchAll(/(update|delete from) public\.ai_assistant_threads[^`]*`/g))
      expect(m[0]).toMatch(/shop_id = \$\d and user_id = \$\d/);
    expect(repo.match(/user_id = \$\d/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });
  it("the repo never updates or deletes a message", () => {
    expect(repo).not.toMatch(/update public\.ai_assistant_messages/);
    expect(repo).not.toMatch(/delete from public\.ai_assistant_messages/);
  });
  it("the service writes the event with the message in one call and never calls the AI or starts a run", () => {
    expect(service).toContain("outbox.enqueue(q, assistantMessageEvent(");
    expect(service).not.toMatch(/startAgentRun|gateway|callPrompt|agent_runs/);
  });
  it("the service takes the person from its arguments and the shop from the verified membership, never from the body", () => {
    expect(service).not.toMatch(/body\.(user_id|shop_id|userId|shopId|agent_id)/);
  });
  it("every route needs ai.use and checks the shop first", () => {
    const routes = [
      ...route.matchAll(
        /router\.(get|post|patch|delete)\(\s*"([^"]*)",\s*requireShop\(identity, "([^"]*)"\)/g,
      ),
    ];
    expect(routes).toHaveLength(7);
    for (const r of routes) expect(r[3]).toBe("ai.use");
    expect(route).not.toMatch(/req\.(body|query)\.(user|shop|agent)/);
  });
  it("the start job reads the principal from the thread, not from the event, and is registered as an AI job", () => {
    expect(start).toContain("principalUserId: thread.userId");
    expect(start).not.toMatch(/payload\.(userId|principal)/);
    expect(worker).toMatch(/eventType: ASSISTANT_MESSAGE_EVENT, ai: true/);
  });
  it("the shop profile function takes no argument, reads the shop of the transaction and is given to the worker only", () => {
    expect(migration).toContain("create function private.ai_shop_profile()");
    expect(migration).toContain("where s.id = private.current_shop_id()");
    expect(migration).toContain("security definer");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("revoke all on function private.ai_shop_profile() from public;");
    expect(migration).toMatch(
      /grant execute on function private\.ai_shop_profile\(\) to app_worker;/,
    );
    expect(migration).not.toMatch(/to app_api/);
  });
});
