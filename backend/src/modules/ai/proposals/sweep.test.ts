import { describe, expect, it } from "vitest";
import {
  EXECUTING_LOST_MINUTES,
  SWEEP_BATCH,
  type StaleRow,
  type StaleStatus,
  type SweepAudit,
  type SweepPort,
  sweepDecision,
  sweepShopBatch,
} from "./sweep.js";

// Phase 33C-3b-2: the pure sweep over a fake port. The SQL, the trigger and the row security are not tested here (sweep-repo.test.ts and
// supabase/tests/ai_proposal_sweep.sql).
const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const row = (id: string, status: StaleStatus, shopId = SHOP): StaleRow => ({
  id,
  shopId,
  agentId: "22222222-2222-4222-8222-222222222222",
  runId: "33333333-3333-4333-8333-333333333333",
  toolKey: "shop.apply_discount",
  status,
});

function fake(rows: StaleRow[], moved: (id: string) => boolean = () => true) {
  const log = {
    locked: [] as { shopId: string; limit: number }[],
    moves: [] as { id: string; from: string; to: string; reason: string | null }[],
    audits: [] as SweepAudit[],
  };
  const port: SweepPort = {
    lockStale: (shopId, limit) => (log.locked.push({ shopId, limit }), Promise.resolve(rows)),
    move: (_shop, id, from, to, reason) => {
      if (!moved(id)) return Promise.resolve(false);
      log.moves.push({ id, from, to, reason });
      return Promise.resolve(true);
    },
    audit: (entry) => (log.audits.push(entry), Promise.resolve()),
  };
  return { port, log };
}

describe("sweepDecision", () => {
  it("proposed and approved past their time expire, with no reason code", () => {
    expect(sweepDecision("proposed")).toEqual({
      to: "expired",
      reason: null,
      action: "ai.proposal.expire",
    });
    expect(sweepDecision("approved")).toEqual({
      to: "expired",
      reason: null,
      action: "ai.proposal.expire",
    });
  });
  it("a lost executing proposal fails with execution_lost", () => {
    expect(sweepDecision("executing")).toEqual({
      to: "failed",
      reason: "execution_lost",
      action: "ai.proposal.fail",
    });
  });
  it("calls a proposal lost only after 15 minutes", () => {
    expect(EXECUTING_LOST_MINUTES).toBe(15);
  });
});

describe("sweepShopBatch", () => {
  it("closes each kind the right way and writes one audit row per move", async () => {
    const { port, log } = fake([
      row("p1", "proposed"),
      row("p2", "approved"),
      row("p3", "executing"),
    ]);
    expect(await sweepShopBatch(port, SHOP)).toEqual({ expired: 2, lost: 1, full: false });
    expect(log.moves).toEqual([
      { id: "p1", from: "proposed", to: "expired", reason: null },
      { id: "p2", from: "approved", to: "expired", reason: null },
      { id: "p3", from: "executing", to: "failed", reason: "execution_lost" },
    ]);
    expect(log.audits.map((a) => [a.row.id, a.action, a.reason])).toEqual([
      ["p1", "ai.proposal.expire", null],
      ["p2", "ai.proposal.expire", null],
      ["p3", "ai.proposal.fail", "execution_lost"],
    ]);
  });
  it("asks for the rows of THIS shop with the batch size", async () => {
    const { port, log } = fake([]);
    expect(await sweepShopBatch(port, SHOP)).toEqual({ expired: 0, lost: 0, full: false });
    expect(log.locked).toEqual([{ shopId: SHOP, limit: SWEEP_BATCH }]);
  });
  it("says the batch is full when it came back full, so the task goes for another round", async () => {
    const rows = [row("a", "proposed"), row("b", "proposed")];
    expect((await sweepShopBatch(fake(rows).port, SHOP, 2)).full).toBe(true);
    expect((await sweepShopBatch(fake(rows).port, SHOP, 3)).full).toBe(false);
  });
  it("a row that was no longer in its state is not counted and has no audit row", async () => {
    const { port, log } = fake(
      [row("p1", "proposed"), row("p2", "executing")],
      (id) => id !== "p1",
    );
    expect(await sweepShopBatch(port, SHOP)).toEqual({ expired: 0, lost: 1, full: false });
    expect(log.audits.map((a) => a.row.id)).toEqual(["p2"]);
  });
  it("throws, and so rolls the transaction back, when a row of another shop comes back", async () => {
    const { port, log } = fake([row("p1", "proposed"), row("p2", "proposed", OTHER)]);
    await expect(sweepShopBatch(port, SHOP)).rejects.toThrow("another shop");
    expect(log.moves.map((m) => m.id)).toEqual(["p1"]);
  });
  it("a failing audit write stops the batch (the move and its audit row are one transaction)", async () => {
    const { port } = fake([row("p1", "proposed")]);
    port.audit = () => Promise.reject(new Error("audit down"));
    await expect(sweepShopBatch(port, SHOP)).rejects.toThrow("audit down");
  });
});
