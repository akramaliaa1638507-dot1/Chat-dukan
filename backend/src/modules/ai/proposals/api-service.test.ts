import { describe, expect, it } from "vitest";
import type { TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import { FakeProposalApiRepo } from "../../../test-support/fake-proposals.js";
import { ToolRegistry } from "../tools/registry.js";
import { fakeSensitiveTool } from "../tools/test-tool.js";
import { createProposalsService, mapProposalDbError } from "./api-service.js";
import { PROPOSAL_APPROVED_EVENT } from "./events.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";

// Phase 33C-3a: the decision service over fakes.
const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const MISSING = "44444444-4444-4444-8444-444444444444";

function setup(
  permissions: string[] = ["ai.approve", "ai.use", "orders.approve"],
  register = true,
) {
  const repo = new FakeProposalApiRepo();
  const sql: string[] = [];
  const q = {
    query: async (text: string, values?: unknown[]) => {
      sql.push(`${text}|${JSON.stringify(values)}`);
      return { rows: [], rowCount: 0 };
    },
  };
  const tx = {
    inShopTx: (_u: string, _s: string, fn: (q: unknown) => Promise<unknown>) => fn(q),
  } as unknown as TxRunner;
  const registry = new ToolRegistry();
  if (register) registry.register(fakeSensitiveTool());
  const events: OutboxEventInput[] = [];
  const outbox = {
    enqueue: async (_q: unknown, e: OutboxEventInput) => {
      events.push(e);
      return { id: "e", inserted: true };
    },
  };
  const service = createProposalsService({ tx, repo, registry, outbox: outbox as never });
  return { repo, sql, events, service, shop: { id: SHOP, permissions } };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "no error";
  } catch (e) {
    return e instanceof HttpError ? e.code : `other:${String(e)}`;
  }
};

describe("list and get", () => {
  it("lists only the shop's proposals, newest first, and filters by status", async () => {
    const t = setup();
    const a = t.repo.seed(SHOP);
    t.repo.seed(OTHER);
    t.repo.seed(SHOP, { status: "rejected" });
    expect((await t.service.list(USER, t.shop)).items).toHaveLength(2);
    expect((await t.service.list(USER, t.shop, "proposed")).items.map((i) => i.id)).toEqual([a]);
  });
  it("shows the expired flag and dates as text", async () => {
    const t = setup();
    t.repo.seed(SHOP, { expiresInMs: -1000 });
    const item = (await t.service.list(USER, t.shop)).items[0]!;
    expect(item.expired).toBe(true);
    expect(typeof item.expires_at).toBe("string");
    expect(item.decided_at).toBeNull();
  });
  it("a proposal of another shop, or one that does not exist, is proposal_not_found", async () => {
    const t = setup();
    const other = t.repo.seed(OTHER);
    expect(await code(t.service.get(USER, t.shop, other))).toBe("proposal_not_found");
    expect(await code(t.service.get(USER, t.shop, MISSING))).toBe("proposal_not_found");
  });
});

describe("decide", () => {
  it("approve records the person and the time, writes one audit row with the tool key and no input", async () => {
    const t = setup();
    const id = t.repo.seed(SHOP);
    const r = await t.service.decide(USER, t.shop, id, "approve", "req-1");
    expect(r).toMatchObject({ id, status: "approved", decided_by: USER });
    expect(r.decided_at).not.toBeNull();
    const audit = t.sql.filter((s) => s.includes("audit"));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toContain("ai.proposal.approve");
    expect(audit[0]).toContain("shop.apply_discount");
    expect(audit[0]).not.toContain("percent");
  });
  it("approve writes ONE outbox event for the worker, with ids only; reject, cancel and every refusal write none", async () => {
    const t = setup();
    const a = t.repo.seed(SHOP);
    await t.service.decide(USER, t.shop, a, "approve");
    expect(t.events).toEqual([
      {
        shopId: SHOP,
        eventType: PROPOSAL_APPROVED_EVENT,
        idempotencyKey: `${PROPOSAL_APPROVED_EVENT}:${a}`,
        aggregateType: "ai_action_proposal",
        aggregateId: a,
        threadKey: `proposal:${a}`,
        payload: { proposalId: a },
      },
    ]);
    const b = t.repo.seed(SHOP);
    const c = t.repo.seed(SHOP);
    await t.service.decide(USER, t.shop, b, "reject");
    await t.service.decide(USER, t.shop, c, "cancel");
    await code(t.service.decide(USER, t.shop, a, "approve"));
    await code(t.service.decide(USER, setup(["ai.approve"]).shop, t.repo.seed(SHOP), "approve"));
    expect(t.events).toHaveLength(1);
  });
  it("reject and cancel need no tool permission and move to rejected and cancelled", async () => {
    const t = setup(["ai.approve"], false);
    const a = t.repo.seed(SHOP);
    const b = t.repo.seed(SHOP);
    expect((await t.service.decide(USER, t.shop, a, "reject")).status).toBe("rejected");
    expect((await t.service.decide(USER, t.shop, b, "cancel")).status).toBe("cancelled");
  });
  it("approve needs the permission of the tool itself, and nothing is written without it", async () => {
    const t = setup(["ai.approve"]);
    const id = t.repo.seed(SHOP);
    expect(await code(t.service.decide(USER, t.shop, id, "approve"))).toBe("forbidden");
    expect(t.repo.items[0]!.status).toBe("proposed");
    expect(t.sql.filter((s) => s.includes("audit"))).toHaveLength(0);
  });
  it("approve of a tool that is no longer registered, or is not sensitive, is proposal_tool_unavailable", async () => {
    const t = setup(undefined, false);
    const id = t.repo.seed(SHOP);
    expect(await code(t.service.decide(USER, t.shop, id, "approve"))).toBe(
      "proposal_tool_unavailable",
    );
    const t2 = setup();
    const r2 = t2.repo.seed(SHOP, { tool_key: "shop.unknown_tool" });
    expect(await code(t2.service.decide(USER, t2.shop, r2, "approve"))).toBe(
      "proposal_tool_unavailable",
    );
  });
  it("a proposal that already has a decision, or ended in any other state, is proposal_not_waiting", async () => {
    const t = setup();
    for (const status of [
      "approved",
      "rejected",
      "cancelled",
      "expired",
      "executing",
      "executed",
      "failed",
    ] as const) {
      const id = t.repo.seed(SHOP, { status });
      expect(await code(t.service.decide(USER, t.shop, id, "reject"))).toBe("proposal_not_waiting");
    }
  });
  it("a proposal past its time is proposal_expired and stays proposed", async () => {
    const t = setup();
    const id = t.repo.seed(SHOP, { expiresInMs: -1000 });
    expect(await code(t.service.decide(USER, t.shop, id, "approve"))).toBe("proposal_expired");
    expect(t.repo.items[0]!.status).toBe("proposed");
  });
  it("a proposal of another shop cannot be decided: proposal_not_found", async () => {
    const t = setup();
    const id = t.repo.seed(OTHER);
    expect(await code(t.service.decide(USER, t.shop, id, "reject"))).toBe("proposal_not_found");
    expect(t.repo.items[0]!.status).toBe("proposed");
  });
  it("the second of two decisions loses with proposal_not_waiting", async () => {
    const t = setup();
    const id = t.repo.seed(SHOP);
    expect((await t.service.decide(USER, t.shop, id, "approve")).status).toBe("approved");
    expect(await code(t.service.decide(USER, t.shop, id, "reject"))).toBe("proposal_not_waiting");
  });
  it("if the row is taken between the read and the write, it is proposal_not_waiting", async () => {
    const t = setup();
    const id = t.repo.seed(SHOP);
    t.repo.decide = async () => null;
    expect(await code(t.service.decide(USER, t.shop, id, "approve"))).toBe("proposal_not_waiting");
  });
});

describe("mapProposalDbError", () => {
  it("maps the refusals of migration 36 and leaves anything else alone", () => {
    const e = (c: string) => Object.assign(new Error("x"), { code: c });
    expect(mapProposalDbError(e("CD054"))).toMatchObject({ status: 403, code: "forbidden" });
    expect(mapProposalDbError(e("CD055"))).toMatchObject({ status: 409, code: "proposal_expired" });
    expect(mapProposalDbError(e("CD052"))).toMatchObject({
      status: 409,
      code: "proposal_not_waiting",
    });
    expect(mapProposalDbError(e("CD053"))).toMatchObject({
      status: 409,
      code: "proposal_not_waiting",
    });
    const other = e("XX000");
    expect(mapProposalDbError(other)).toBe(other);
  });
});
