import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { aiNotesHandler } from "./ai-notes-handler.js";

// Phase 134: the handler of the internal notes with a recording fake. What the table may hold is decided by migration 54 (supabase/tests/ai_notes.sql).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ctx = { shopId: SHOP, customerId: CUSTOMER, now: new Date("2026-12-17T00:00:00Z") };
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

describe("aiNotesHandler", () => {
  it("covers public.ai_notes, exports and erases", () => {
    expect(aiNotesHandler.id).toBe("ai_notes");
    expect(aiNotesHandler.tables).toEqual(["public.ai_notes"]);
    expect(typeof aiNotesHandler.erase).toBe("function");
  });
  it("exports the notes on the customer's conversations with the privacy flag on, pinned to the shop, without the agent or the run", async () => {
    const f = fake([
      { id: "r1", created_at: new Date("2026-12-10T00:00:00Z"), text: "asked twice" },
    ]);
    const out = (await aiNotesHandler.export(f.q, ctx)) as { ai_notes: Record<string, unknown>[] };
    expect(out.ai_notes[0]).toMatchObject({
      id: "r1",
      created_at: "2026-12-10T00:00:00.000Z",
      text: "asked twice",
    });
    expect(f.calls[0]?.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    expect(f.calls[1]?.values).toEqual([SHOP, CUSTOMER]);
    expect(f.calls[1]?.sql).toMatch(
      /join public\.conversations c on c\.shop_id = n\.shop_id and c\.id = n\.conversation_id/,
    );
    expect(f.calls[1]?.sql).toMatch(/where n\.shop_id = \$1 and c\.customer_id = \$2/);
    expect(f.calls[1]?.sql).not.toMatch(/agent_id|run_id/);
  });
  it("erases by deleting the notes on the customer's conversations in this shop only, and reports the count", async () => {
    const f = fake([], 3);
    expect(await aiNotesHandler.erase?.(f.q, ctx)).toEqual({ ai_notes: 3 });
    expect(f.calls[0]?.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    expect(f.calls[1]?.sql).toMatch(/^\s*delete from public\.ai_notes n/);
    expect(f.calls[1]?.sql).toMatch(
      /n\.shop_id = \$1 and c\.shop_id = n\.shop_id and c\.id = n\.conversation_id and c\.customer_id = \$2/,
    );
    expect(f.calls[1]?.values).toEqual([SHOP, CUSTOMER]);
  });
});
