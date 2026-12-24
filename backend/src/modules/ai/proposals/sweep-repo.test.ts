import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { pgShopsWithStaleProposals, pgSweepPort } from "./sweep-repo.js";

// Phase 33C-3b-2: the SQL of the sweep port (fake database: the text and the values are checked, not the database).
const SHOP = "11111111-1111-4111-8111-111111111111";
const ID = "44444444-4444-4444-8444-444444444444";

function db(answer: unknown[] = []) {
  const calls: { text: string; values: unknown[] | undefined }[] = [];
  const q: Queryable = {
    query: async (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      return { rows: answer as never[], rowCount: answer.length };
    },
  };
  return { q, calls };
}

describe("pgShopsWithStaleProposals", () => {
  it("calls the narrow function with the limit and the 15 minutes, and returns shop ids only", async () => {
    const { q, calls } = db([{ shop_id: SHOP }]);
    expect(await pgShopsWithStaleProposals(q, 200)).toEqual([SHOP]);
    expect(calls[0]!.text).toBe("select shop_id from private.shops_with_stale_proposals($1, $2)");
    expect(calls[0]!.values).toEqual([200, 15]);
  });
});

describe("pgSweepPort", () => {
  it("locks the stale rows of THIS shop and skips rows another transaction holds", async () => {
    const { q, calls } = db([
      {
        id: ID,
        shop_id: SHOP,
        agent_id: "a",
        run_id: "r",
        tool_key: "shop.apply_discount",
        status: "executing",
      },
    ]);
    const rows = await pgSweepPort(q).lockStale(SHOP, 100);
    expect(rows).toEqual([
      {
        id: ID,
        shopId: SHOP,
        agentId: "a",
        runId: "r",
        toolKey: "shop.apply_discount",
        status: "executing",
      },
    ]);
    const t = calls[0]!.text;
    expect(t).toContain("where shop_id = $1");
    expect(t).toContain("status in ('proposed', 'approved') and expires_at <= now()");
    expect(t).toContain(
      "status = 'executing' and state_changed_at <= now() - make_interval(mins => $3)",
    );
    expect(t).toMatch(/for update skip locked/);
    expect(calls[0]!.values).toEqual([SHOP, 100, 15]);
  });
  it("selects no input column", async () => {
    const { q, calls } = db([]);
    await pgSweepPort(q).lockStale(SHOP, 10);
    expect(calls[0]!.text.split("from public.ai_action_proposals")[0]).not.toContain("input");
  });
  it("moves a row only from the state it was read in, in this shop, writing the state and its reason", async () => {
    const { q, calls } = db([{ id: ID }]);
    expect(await pgSweepPort(q).move(SHOP, ID, "executing", "failed", "execution_lost")).toBe(true);
    expect(calls[0]!.text).toBe(
      "update public.ai_action_proposals set status = $4, status_reason = $5 where shop_id = $1 and id = $2 and status = $3 returning id",
    );
    expect(calls[0]!.values).toEqual([SHOP, ID, "executing", "failed", "execution_lost"]);
  });
  it("says false when nothing was moved", async () => {
    expect(await pgSweepPort(db([]).q).move(SHOP, ID, "proposed", "expired", null)).toBe(false);
  });
  it("writes the audit row as the SYSTEM, with the tool key and the reason and no input", async () => {
    const { q, calls } = db([{ id: "x" }]);
    await pgSweepPort(q).audit({
      action: "ai.proposal.fail",
      reason: "execution_lost",
      row: {
        id: ID,
        shopId: SHOP,
        agentId: "22222222-2222-4222-8222-222222222222",
        runId: "33333333-3333-4333-8333-333333333333",
        toolKey: "shop.apply_discount",
        status: "executing",
      },
    });
    const text = JSON.stringify(calls);
    expect(text).toContain("ai.proposal.fail");
    expect(text).toContain("execution_lost");
    expect(text).toContain("shop.apply_discount");
    expect(text).toContain("system");
    expect(text).not.toContain("input");
  });
});
