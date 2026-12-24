import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { aiRecommendationsHandler } from "./ai-recommendations-handler.js";

// Phase 123: the handler of the refund recommendations with a recording fake. What the table may hold is decided by migration 51 (supabase/tests/ai_recommendations.sql).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ctx = { shopId: SHOP, customerId: CUSTOMER, now: new Date("2026-12-14T00:00:00Z") };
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

describe("aiRecommendationsHandler", () => {
  it("covers public.ai_recommendations, exports and erases", () => {
    expect(aiRecommendationsHandler.id).toBe("ai_recommendations");
    expect(aiRecommendationsHandler.tables).toEqual(["public.ai_recommendations"]);
    expect(typeof aiRecommendationsHandler.erase).toBe("function");
  });
  it("exports the recommendations of the customer's orders with the privacy flag on, pinned to the shop, without the agent or the run", async () => {
    const f = fake([
      { id: "r1", created_at: new Date("2026-12-10T00:00:00Z"), rationale: "damaged" },
    ]);
    const out = (await aiRecommendationsHandler.export(f.q, ctx)) as {
      ai_recommendations: Record<string, unknown>[];
    };
    expect(out.ai_recommendations[0]).toMatchObject({
      id: "r1",
      created_at: "2026-12-10T00:00:00.000Z",
      rationale: "damaged",
    });
    expect(f.calls[0]?.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    expect(f.calls[1]?.values).toEqual([SHOP, CUSTOMER]);
    expect(f.calls[1]?.sql).toMatch(
      /join public\.orders o on o\.shop_id = a\.shop_id and o\.id = a\.order_id/,
    );
    expect(f.calls[1]?.sql).toMatch(/where a\.shop_id = \$1 and o\.customer_id = \$2/);
    expect(f.calls[1]?.sql).not.toMatch(/agent_id|run_id|evidence/);
  });
  it("erases by deleting the customer's recommendations in this shop only, and reports the count", async () => {
    const f = fake([], 3);
    expect(await aiRecommendationsHandler.erase?.(f.q, ctx)).toEqual({ ai_recommendations: 3 });
    expect(f.calls[0]?.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    expect(f.calls[1]?.sql).toMatch(/^\s*delete from public\.ai_recommendations a/);
    expect(f.calls[1]?.sql).toMatch(
      /a\.shop_id = \$1 and o\.shop_id = a\.shop_id and o\.id = a\.order_id and o\.customer_id = \$2/,
    );
    expect(f.calls[1]?.values).toEqual([SHOP, CUSTOMER]);
  });
});
