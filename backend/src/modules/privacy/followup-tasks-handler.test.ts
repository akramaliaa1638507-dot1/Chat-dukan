import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { followupTasksHandler } from "./followup-tasks-handler.js";

// Phase 141: the handler of the follow-up tasks with a recording fake. What the table may hold is decided by migration 57 (supabase/tests/followup_tasks.sql).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ctx = { shopId: SHOP, customerId: CUSTOMER, now: new Date("2026-12-20T00:00:00Z") };
function fake(rows: Record<string, unknown>[], rowCount = rows.length) {
  const calls: { sql: string; values: unknown[] | undefined }[] = [];
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      return { rows: rows as never[], rowCount };
    },
  };
  return { q, calls };
}

describe("followupTasksHandler", () => {
  it("covers public.followup_tasks, exports and erases", () => {
    expect(followupTasksHandler.id).toBe("followup_tasks");
    expect(followupTasksHandler.tables).toEqual(["public.followup_tasks"]);
    expect(typeof followupTasksHandler.erase).toBe("function");
  });
  it("exports the tasks on the customer's conversations with the privacy flag on, pinned to the shop, without the agent or the run", async () => {
    const f = fake([
      {
        id: "r1",
        created_at: new Date("2026-12-10T00:00:00Z"),
        title: "call back",
        status: "open",
      },
    ]);
    const out = (await followupTasksHandler.export(f.q, ctx)) as {
      followup_tasks: Record<string, unknown>[];
    };
    expect(out.followup_tasks[0]).toMatchObject({
      id: "r1",
      created_at: "2026-12-10T00:00:00.000Z",
      title: "call back",
      status: "open",
    });
    expect(f.calls[0]?.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    expect(f.calls[1]?.values).toEqual([SHOP, CUSTOMER]);
    expect(f.calls[1]?.sql).toMatch(
      /join public\.conversations c on c\.shop_id = t\.shop_id and c\.id = t\.conversation_id/,
    );
    expect(f.calls[1]?.sql).toMatch(/where t\.shop_id = \$1 and c\.customer_id = \$2/);
    expect(f.calls[1]?.sql).not.toMatch(/agent_id|run_id|done_by/);
  });
  it("erases by deleting the tasks on the customer's conversations in this shop only, and reports the count", async () => {
    const f = fake([], 3);
    expect(await followupTasksHandler.erase?.(f.q, ctx)).toEqual({ followup_tasks: 3 });
    expect(f.calls[0]?.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    expect(f.calls[1]?.sql).toMatch(/^\s*delete from public\.followup_tasks t/);
    expect(f.calls[1]?.sql).toMatch(
      /t\.shop_id = \$1 and c\.shop_id = t\.shop_id and c\.id = t\.conversation_id and c\.customer_id = \$2/,
    );
    expect(f.calls[1]?.values).toEqual([SHOP, CUSTOMER]);
  });
});
