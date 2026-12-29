import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { createCustomerChatService } from "./customer-chat.js";

// Phase 264: in-memory stand-in. The SQL, rights and triggers are not tested here.
const make = (budget = false) => {
  let status: string | null = null;
  const writes: string[] = [];
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("ai_budgets")) return { rows: (budget ? [{}] : []) as never[], rowCount: 0 };
      if (sql.startsWith("select")) return { rows: (status ? [{ id: "a", status }] : []) as never[], rowCount: 0 };
      if (sql.includes("public.ai_agents")) { status = String(values?.[1]); writes.push(status); return { rows: [{ id: "a" }] as never[], rowCount: 1 }; }
      return { rows: [] as never[], rowCount: 0 };
    },
  };
  const tx = { inShopTx: (_u: string, _s: string, fn: (x: Queryable) => Promise<unknown>) => fn(q) } as unknown as TxRunner;
  return { s: createCustomerChatService({ tx }), writes };
};

// The audit writer refuses anything but a UUID.
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";

describe("customer chat switch", () => {
  it("is off until the shop turns it on; repeats write nothing", async () => {
    const { s, writes } = make();
    expect(await s.get(U, S)).toEqual({ enabled: false, budget_set: false });
    await s.set(U, S, false);
    expect(writes).toEqual([]);
    await s.set(U, S, true);
    await s.set(U, S, true);
    await s.set(U, S, false);
    expect(writes).toEqual(["active", "disabled"]);
    expect(await s.get(U, S)).toEqual({ enabled: false, budget_set: false });
  });

  it("says whether a budget exists (phase 265)", async () => {
    expect(await make(true).s.get(U, S)).toEqual({ enabled: false, budget_set: true });
  });
});
