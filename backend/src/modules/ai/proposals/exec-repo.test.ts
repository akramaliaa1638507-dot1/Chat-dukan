import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { pgExecPort } from "./exec-repo.js";
import { PROPOSAL_APPROVED_EVENT, proposalApprovedEvent } from "./events.js";

// Phase 33C-3b-1: the SQL of the execution port and the event (fake database).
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

describe("pgExecPort", () => {
  it("locks the row of THIS shop for update, with its time check and the number of the call that made it", async () => {
    const { q, calls } = db([
      {
        id: ID,
        shop_id: SHOP,
        agent_id: "a",
        run_id: "r",
        tool_key: "shop.apply_discount",
        input: { percent: 10 },
        status: "approved",
        past_expiry: false,
        decided_by: "u",
        call_seq: 3,
      },
    ]);
    const row = await pgExecPort(q, []).lock(SHOP, ID);
    expect(row).toEqual({
      id: ID,
      shopId: SHOP,
      agentId: "a",
      runId: "r",
      toolKey: "shop.apply_discount",
      input: { percent: 10 },
      status: "approved",
      pastExpiry: false,
      decidedBy: "u",
      callSeq: 3,
    });
    expect(calls[0]!.text).toMatch(/where p\.shop_id = \$1 and p\.id = \$2 for update of p/);
    expect(calls[0]!.text).toMatch(/expires_at <= now\(\)/);
    expect(calls[0]!.text).toMatch(/c\.proposal_id = p\.id/);
    expect(calls[0]!.values).toEqual([SHOP, ID]);
  });
  it("answers null for a row that is not in the shop", async () => {
    expect(await pgExecPort(db([]).q, []).lock(SHOP, ID)).toBeNull();
  });
  it("reads a member's permissions with the same function the trigger of the table uses", async () => {
    const { q, calls } = db([{ perms: ["ai.approve", "orders.approve"] }]);
    expect(await pgExecPort(q, []).memberPermissions(SHOP, "u")).toEqual([
      "ai.approve",
      "orders.approve",
    ]);
    expect(calls[0]!.text).toContain("private.member_permissions($1, $2)");
    expect(calls[0]!.values).toEqual([SHOP, "u"]);
    expect(await pgExecPort(db([{ perms: null }]).q, []).memberPermissions(SHOP, "u")).toBeNull();
  });
  it("moves the state with the shop in the where, writing only the state and its reason", async () => {
    const { q, calls } = db([{ id: ID }]);
    await pgExecPort(q, []).move(SHOP, ID, "failed", "tool_error");
    expect(calls[0]!.text).toBe(
      "update public.ai_action_proposals set status = $3, status_reason = $4 where shop_id = $1 and id = $2 returning id",
    );
    expect(calls[0]!.values).toEqual([SHOP, ID, "failed", "tool_error"]);
  });
  it("throws when no row was moved, so the transaction is rolled back and the event is tried again", async () => {
    await expect(pgExecPort(db([]).q, []).move(SHOP, ID, "executed", null)).rejects.toThrow(
      "proposal state not written",
    );
  });
  it("writes the audit row as the AGENT, with the run and the approver, the tool key and no input", async () => {
    const { q, calls } = db([{ id: "x" }]);
    await pgExecPort(q, []).audit({
      action: "ai.proposal.execute",
      reason: null,
      row: {
        id: ID,
        shopId: SHOP,
        agentId: "22222222-2222-4222-8222-222222222222",
        runId: "33333333-3333-4333-8333-333333333333",
        toolKey: "shop.apply_discount",
        input: { percent: 10 },
        status: "executing",
        pastExpiry: false,
        decidedBy: "55555555-5555-4555-8555-555555555555",
        callSeq: 3,
      },
    });
    const text = JSON.stringify(calls);
    expect(text).toContain("ai.proposal.execute");
    expect(text).toContain("shop.apply_discount");
    expect(text).not.toContain("percent");
  });
});

describe("proposalApprovedEvent", () => {
  it("is one event per proposal, one thread per proposal, ids only", () => {
    expect(proposalApprovedEvent(SHOP, ID)).toEqual({
      shopId: SHOP,
      eventType: "ai.proposal_approved",
      idempotencyKey: `ai.proposal_approved:${ID}`,
      aggregateType: "ai_action_proposal",
      aggregateId: ID,
      threadKey: `proposal:${ID}`,
      payload: { proposalId: ID },
    });
    expect(PROPOSAL_APPROVED_EVENT).toBe("ai.proposal_approved");
  });
});
