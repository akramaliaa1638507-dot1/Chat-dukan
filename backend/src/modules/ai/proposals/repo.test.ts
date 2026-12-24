import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { pgProposalPort } from "./repo.js";

// Phase 33C-2: the SQL of the proposal port (fake database).
const SHOP = "11111111-1111-4111-8111-111111111111";
const RUN = "33333333-3333-4333-8333-333333333333";
const ID = "66666666-6666-4666-8666-666666666666";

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

describe("pgProposalPort", () => {
  it("locks the shop with a transaction level advisory lock", async () => {
    const { q, calls } = db();
    await pgProposalPort(q).lockShop(SHOP);
    expect(calls[0]!.text).toMatch(
      /pg_advisory_xact_lock\(hashtextextended\('ai_action_proposals:'/,
    );
    expect(calls[0]!.values).toEqual([SHOP]);
  });
  it("counts only waiting proposals that have not expired", async () => {
    const { q, calls } = db([{ n: "7" }]);
    expect(await pgProposalPort(q).countOpen(SHOP)).toBe(7);
    expect(calls[0]!.text).toMatch(/status = 'proposed' and expires_at > now\(\)/);
    expect(calls[0]!.values).toEqual([SHOP]);
  });
  it("looks for a twin by shop, tool key and the same JSON input, among waiting proposals", async () => {
    const { q, calls } = db([{ found: true }]);
    expect(await pgProposalPort(q).hasOpenTwin(SHOP, "shop.apply_discount", { percent: 10 })).toBe(
      true,
    );
    expect(calls[0]!.text).toMatch(
      /tool_key = \$2 and input = \$3::jsonb and status = 'proposed' and expires_at > now\(\)/,
    );
    expect(calls[0]!.values).toEqual([SHOP, "shop.apply_discount", '{"percent":10}']);
  });
  it("reads the evidence as the ids of the run's executed read calls, oldest first, with a limit", async () => {
    const { q, calls } = db([{ id: ID }]);
    expect(await pgProposalPort(q).evidenceIds(RUN, 20)).toEqual([ID]);
    expect(calls[0]!.text).toMatch(
      /risk_class = 'read' and outcome = 'executed' order by seq limit \$2/,
    );
    expect(calls[0]!.values).toEqual([RUN, 20]);
  });
  it("inserts one row and returns its id; the state, the decision and the times are left to the table", async () => {
    const { q, calls } = db([{ id: ID }]);
    const id = await pgProposalPort(q).insert({
      shopId: SHOP,
      agentId: "a",
      runId: RUN,
      toolKey: "shop.apply_discount",
      input: { percent: 10 },
      summary: "s",
      evidence: [ID],
      ttlHours: 24,
    });
    expect(id).toBe(ID);
    expect(calls[0]!.text).toMatch(
      /insert into public\.ai_action_proposals \(shop_id, agent_id, run_id, tool_key, input, summary, evidence, expires_at\)/,
    );
    expect(calls[0]!.text).not.toMatch(/status|decided|executed/);
    expect(calls[0]!.values).toEqual([
      SHOP,
      "a",
      RUN,
      "shop.apply_discount",
      '{"percent":10}',
      "s",
      `["${ID}"]`,
      24,
    ]);
  });
  it("throws on an odd row", async () => {
    await expect(
      pgProposalPort(db([{ id: "nope" }]).q).insert({
        shopId: SHOP,
        agentId: "a",
        runId: RUN,
        toolKey: "a.b",
        input: {},
        summary: "s",
        evidence: [],
        ttlHours: 24,
      }),
    ).rejects.toThrow();
  });
});
