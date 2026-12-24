import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import type { AgentState } from "../tools/access.js";
import { ToolRegistry } from "../tools/registry.js";
import type { ToolContext, ToolDefinition } from "../tools/registry.js";
import { fakeSensitiveTool } from "../tools/test-tool.js";
import { runApprovedProposal } from "./execute.js";
import type { ExecAudit, ExecPort, ExecRow } from "./execute.js";

// Phase 33C-3b-1: running an approved proposal over a fake port. Two transactions, as in the real thing.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const PID = "44444444-4444-4444-8444-444444444444";
const APPROVER = "55555555-5555-4555-8555-555555555555";
const INPUT = { product_id: "66666666-6666-4666-8666-666666666666", percent: 10 };

interface World {
  row: ExecRow;
  agent: AgentState | null;
  grant: { enabled: boolean; limits: Record<string, unknown> } | null;
  blocked: boolean;
  perms: string[] | null;
}
const world = (over: Partial<World> = {}): World => ({
  row: {
    id: PID,
    shopId: SHOP,
    agentId: AGENT,
    runId: RUN,
    toolKey: "shop.apply_discount",
    input: INPUT,
    status: "approved",
    pastExpiry: false,
    decidedBy: APPROVER,
    callSeq: 3,
  },
  agent: {
    scope: "shop",
    shopId: SHOP,
    kind: "merchant_assistant",
    status: "active",
    autonomyLevel: 3,
  },
  grant: { enabled: true, limits: { max_percent: 20 } },
  blocked: false,
  perms: ["ai.approve", "orders.approve"],
  ...over,
});

function setup(
  w: World,
  tools: ToolDefinition[] = [fakeSensitiveTool({ execute: async () => ({ total: 1 }) })],
) {
  const log: string[] = [];
  const audits: ExecAudit[] = [];
  const ctxs: ToolContext[] = [];
  let txs = 0;
  const registry = new ToolRegistry();
  const wrapped = tools.map((t) =>
    t.execute
      ? {
          ...t,
          execute: async (c: ToolContext, i: unknown) => {
            ctxs.push(c);
            log.push("tool");
            return t.execute!(c, i);
          },
        }
      : t,
  );
  for (const t of wrapped) registry.register(t);
  const portFor = (q: Queryable): ExecPort => ({
    q,
    lock: async () => {
      log.push(`lock:${w.row.status}`);
      return { ...w.row };
    },
    agent: async () => w.agent,
    grant: async () => w.grant,
    blocked: async () => w.blocked,
    memberPermissions: async () => w.perms,
    move: async (_s, _p, to, reason) => {
      log.push(`move:${to}${reason ? `:${reason}` : ""}`);
      w.row.status = to;
    },
    savepoint: async () => {
      log.push("savepoint");
    },
    rollbackToSavepoint: async () => {
      log.push("rollback");
    },
    releaseSavepoint: async () => {
      log.push("release");
    },
    audit: async (e) => {
      audits.push(e);
      log.push(`audit:${e.action}`);
    },
  });
  const tx = {
    inAgentTx: async (_s: string, fn: (q: Queryable) => Promise<unknown>) => {
      txs += 1;
      log.push(`tx${txs}`);
      return fn({} as Queryable);
    },
  };
  const run = () =>
    runApprovedProposal({ registry, tx: tx as never, portFor }, { shopId: SHOP, proposalId: PID });
  return { run, log, audits, ctxs, txs: () => txs, w };
}

describe("runApprovedProposal: the normal path", () => {
  it("re-validates, marks executing in the first transaction, runs the tool once in the second, then marks executed", async () => {
    const t = setup(world());
    expect(await t.run()).toEqual({ status: "executed" });
    expect(t.log).toEqual([
      "tx1",
      "lock:approved",
      "move:executing",
      "tx2",
      "lock:executing",
      "savepoint",
      "tool",
      "release",
      "move:executed",
      "audit:ai.proposal.execute",
    ]);
    expect(t.txs()).toBe(2);
  });
  it("gives the tool the proposal key, the original call number, the grant limits and the shop of the proposal", async () => {
    const t = setup(world());
    await t.run();
    expect(t.ctxs[0]).toMatchObject({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      callIndex: 3,
      effectKey: `proposal:${PID}`,
      limits: { max_percent: 20 },
    });
  });
  it("gives the tool the VALIDATED input", async () => {
    let seen: unknown;
    const t = setup(world(), [
      fakeSensitiveTool({
        execute: async (_c, i) => {
          seen = i;
          return { total: 1 };
        },
      }),
    ]);
    await t.run();
    expect(seen).toEqual(INPUT);
  });
  it("the audit row is written once, with no input", async () => {
    const t = setup(world());
    await t.run();
    expect(t.audits).toHaveLength(1);
    expect(t.audits[0]).toMatchObject({ action: "ai.proposal.execute", reason: null });
    expect(JSON.stringify(t.audits[0]!.row.toolKey)).toContain("apply_discount");
  });
});

describe("runApprovedProposal: once only", () => {
  it("anything but approved is skipped and nothing runs: a repeat of the event does nothing", async () => {
    for (const status of [
      "proposed",
      "rejected",
      "cancelled",
      "expired",
      "executing",
      "executed",
      "failed",
    ] as const) {
      const w = world();
      w.row.status = status;
      const t = setup(w);
      expect(await t.run()).toEqual({ status: "skipped", why: "not_approved" });
      expect(t.log).not.toContain("tool");
      expect(t.log.filter((l) => l.startsWith("move"))).toEqual([]);
    }
  });
  it("running the same proposal twice runs the tool once", async () => {
    const t = setup(world());
    expect(await t.run()).toEqual({ status: "executed" });
    expect(await t.run()).toEqual({ status: "skipped", why: "not_approved" });
    expect(t.log.filter((l) => l === "tool")).toHaveLength(1);
  });
  it("a proposal that is not found is skipped", async () => {
    const t = setup(world());
    const registry = new ToolRegistry();
    const r = await runApprovedProposal(
      {
        registry,
        tx: {
          inAgentTx: async (_s: string, fn: (q: Queryable) => Promise<unknown>) =>
            fn({} as Queryable),
        } as never,
        portFor: (q) => ({ ...({} as ExecPort), q, lock: async () => null }),
      },
      { shopId: SHOP, proposalId: PID },
    );
    expect(r).toEqual({ status: "skipped", why: "not_found" });
    expect(t.log).toEqual([]);
  });
  it("executing is written BEFORE the tool runs, in a transaction that has ended (so a dead worker leaves executing, never a second run)", async () => {
    const t = setup(world());
    await t.run();
    expect(t.log.indexOf("move:executing")).toBeLessThan(t.log.indexOf("tx2"));
    expect(t.log.indexOf("tx2")).toBeLessThan(t.log.indexOf("tool"));
  });
  it("if the second transaction finds the row no longer executing, the tool does not run", async () => {
    const w = world();
    const registry = new ToolRegistry();
    let ran = 0;
    registry.register(
      fakeSensitiveTool({
        execute: async () => {
          ran += 1;
          return { total: 1 };
        },
      }),
    );
    let locks = 0;
    const tx = {
      inAgentTx: async (_s: string, fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
    };
    const portFor = (q: Queryable): ExecPort => ({
      q,
      // The first lock sees the approved row; between the two transactions someone else closed it.
      lock: async () => {
        locks += 1;
        return { ...w.row, status: locks === 1 ? "approved" : "failed" };
      },
      agent: async () => w.agent,
      grant: async () => w.grant,
      blocked: async () => false,
      memberPermissions: async () => w.perms,
      move: async () => undefined,
      savepoint: async () => undefined,
      rollbackToSavepoint: async () => undefined,
      releaseSavepoint: async () => undefined,
      audit: async () => undefined,
    });
    expect(
      await runApprovedProposal(
        { registry, tx: tx as never, portFor },
        { shopId: SHOP, proposalId: PID },
      ),
    ).toEqual({ status: "skipped", why: "not_executing" });
    expect(ran).toBe(0);
  });
});

describe("runApprovedProposal: re-validation (each failure closes the proposal as failed with a code and runs nothing)", () => {
  const failsWith = async (t: ReturnType<typeof setup>, reason: string) => {
    expect(await t.run()).toEqual({ status: "failed", reason });
    expect(t.log).toContain(`move:failed:${reason}`);
    expect(t.log).not.toContain("tool");
    expect(t.log).not.toContain("move:executing");
    expect(t.audits.map((a) => a.action)).toEqual(["ai.proposal.fail"]);
    expect(t.txs()).toBe(1);
  };
  it("the tool is no longer registered", async () =>
    failsWith(setup(world(), []), "tool_unavailable"));
  it("the tool has lost its execute function", async () =>
    failsWith(setup(world(), [fakeSensitiveTool()]), "tool_unavailable"));
  it("the tool became a money tool (not proposable)", async () => {
    const w = world();
    w.row.toolKey = "refund.request_bulk";
    const bad = {
      ...fakeSensitiveTool({ execute: async () => ({}) }),
      key: "refund.request_bulk",
    } as ToolDefinition;
    const registry = { get: (k: string) => (k === bad.key ? bad : undefined) };
    const t = setup(w, []);
    const r = await runApprovedProposal(
      {
        registry,
        tx: {
          inAgentTx: async (_s: string, fn: (q: Queryable) => Promise<unknown>) =>
            fn({} as Queryable),
        } as never,
        portFor: (q) => ({
          ...({} as ExecPort),
          q,
          lock: async () => ({ ...w.row }),
          move: async () => undefined,
          audit: async () => undefined,
        }),
      },
      { shopId: SHOP, proposalId: PID },
    );
    expect(r).toEqual({ status: "failed", reason: "tool_unavailable" });
    expect(t.log).toEqual([]);
  });
  it("the stored input no longer fits the schema", async () => {
    const w = world();
    w.row.input = { product_id: INPUT.product_id, percent: 99 };
    return failsWith(setup(w), "input_invalid");
  });
  it("the stored input holds free text", async () => {
    const w = world();
    w.row.input = { ...INPUT, note: "hello there" };
    return failsWith(setup(w), "input_invalid");
  });
  it("the proposal has no approver recorded", async () => {
    const w = world();
    w.row.decidedBy = null;
    return failsWith(setup(w), "approver_unknown");
  });
  it("the approver is no longer an active member", async () =>
    failsWith(setup(world({ perms: null })), "approver_lost_permission"));
  it("the approver lost ai.approve", async () =>
    failsWith(setup(world({ perms: ["orders.approve"] })), "approver_lost_permission"));
  it("the approver lost the permission of the tool itself", async () =>
    failsWith(setup(world({ perms: ["ai.approve"] })), "human_lacks_permission"));
  it("the agent is gone", async () =>
    failsWith(setup(world({ agent: null })), "agent_unavailable"));
  it("the agent is paused or disabled", async () => {
    await failsWith(
      setup(
        world({
          agent: {
            scope: "shop",
            shopId: SHOP,
            kind: "merchant_assistant",
            status: "paused",
            autonomyLevel: 3,
          },
        }),
      ),
      "agent_not_active",
    );
  });
  it("the agent belongs to another shop", async () => {
    await failsWith(
      setup(
        world({
          agent: {
            scope: "shop",
            shopId: "99999999-9999-4999-8999-999999999999",
            kind: "merchant_assistant",
            status: "active",
            autonomyLevel: 3,
          },
        }),
      ),
      "scope_mismatch",
    );
  });
  it("the autonomy was lowered below 3", async () => {
    await failsWith(
      setup(
        world({
          agent: {
            scope: "shop",
            shopId: SHOP,
            kind: "merchant_assistant",
            status: "active",
            autonomyLevel: 2,
          },
        }),
      ),
      "autonomy_too_low",
    );
  });
  it("the grant is gone or switched off", async () => {
    await failsWith(setup(world({ grant: null })), "no_grant");
    await failsWith(setup(world({ grant: { enabled: false, limits: {} } })), "grant_disabled");
  });
  it("the kill switch is on", async () =>
    failsWith(setup(world({ blocked: true })), "kill_switch"));
});

describe("runApprovedProposal: the time and the tool failing", () => {
  it("an approved proposal whose time has passed becomes expired and nothing runs", async () => {
    const w = world();
    w.row.pastExpiry = true;
    const t = setup(w);
    expect(await t.run()).toEqual({ status: "expired" });
    expect(t.log).toEqual(["tx1", "lock:approved", "move:expired", "audit:ai.proposal.expire"]);
  });
  it("a tool that throws is rolled back to the savepoint and the proposal is failed, in the second transaction", async () => {
    const t = setup(world(), [
      fakeSensitiveTool({
        execute: async () => {
          throw new Error("boom with secret");
        },
      }),
    ]);
    expect(await t.run()).toEqual({ status: "failed", reason: "tool_error" });
    expect(t.log.slice(-3)).toEqual([
      "rollback",
      "move:failed:tool_error",
      "audit:ai.proposal.fail",
    ]);
    expect(t.log).toContain("rollback");
    expect(t.log.indexOf("rollback")).toBeLessThan(t.log.indexOf("move:failed:tool_error"));
    expect(t.log).not.toContain("move:executed");
    expect(JSON.stringify(t.audits)).not.toContain("secret");
  });
  it("a bad output is also a failure", async () => {
    const t = setup(world(), [
      fakeSensitiveTool({
        outputSchema: z.object({ ok: z.literal(true) }).strict(),
        execute: async () => ({ nope: 1 }),
      }),
    ]);
    expect(await t.run()).toEqual({ status: "failed", reason: "bad_output" });
    expect(t.log).toContain("rollback");
  });
  it("a database error while moving the state throws (the worker retries the event; the first transaction is already committed)", async () => {
    const w = world();
    const t = setup(w);
    const registry = new ToolRegistry();
    registry.register(fakeSensitiveTool({ execute: async () => ({ total: 1 }) }));
    let n = 0;
    const tx = {
      inAgentTx: async (_s: string, fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
    };
    const portFor = (q: Queryable): ExecPort => ({
      q,
      lock: async () => ({ ...w.row }),
      agent: async () => w.agent,
      grant: async () => w.grant,
      blocked: async () => false,
      memberPermissions: async () => w.perms,
      move: async (_s, _p, to) => {
        n += 1;
        if (to === "executed") throw new Error("db down");
        w.row.status = to;
      },
      savepoint: async () => undefined,
      rollbackToSavepoint: async () => undefined,
      releaseSavepoint: async () => undefined,
      audit: async () => undefined,
    });
    await expect(
      runApprovedProposal(
        { registry, tx: tx as never, portFor },
        { shopId: SHOP, proposalId: PID },
      ),
    ).rejects.toThrow("db down");
    expect(w.row.status).toBe("executing");
    expect(n).toBe(2);
    expect(t.log).toEqual([]);
  });
});
