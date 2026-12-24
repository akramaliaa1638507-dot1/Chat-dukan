import { describe, expect, it } from "vitest";
import { MAX_OPEN_PROPOSALS_PER_SHOP, MAX_PROPOSAL_EVIDENCE } from "./rules.js";
import { createProposal } from "./service.js";
import type { NewProposalRow, ProposalPort } from "./service.js";
import { fakeSensitiveTool } from "../tools/test-tool.js";

// Phase 33C-2: creating a proposal over a fake port.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const PRODUCT = "55555555-5555-4555-8555-555555555555";
const NEW_ID = "66666666-6666-4666-8666-666666666666";
const INPUT = { product_id: PRODUCT, percent: 10 };

function port(o: { open?: number; twin?: boolean; evidence?: string[] } = {}) {
  const log: string[] = [];
  const rows: NewProposalRow[] = [];
  const p: ProposalPort = {
    lockShop: async () => {
      log.push("lock");
    },
    countOpen: async () => {
      log.push("count");
      return o.open ?? 0;
    },
    hasOpenTwin: async () => {
      log.push("twin");
      return o.twin === true;
    },
    evidenceIds: async (_run, limit) => {
      log.push(`evidence:${limit}`);
      return o.evidence ?? [];
    },
    insert: async (r) => {
      log.push("insert");
      rows.push(r);
      return NEW_ID;
    },
  };
  return { p, log, rows };
}
const call = (over: Partial<Parameters<typeof createProposal>[1]> = {}) => ({
  shopId: SHOP,
  agentId: AGENT,
  runId: RUN,
  tool: fakeSensitiveTool(),
  input: INPUT,
  ...over,
});

describe("createProposal", () => {
  it("writes one row from the validated input, the backend summary, the run's evidence and the default expiry", async () => {
    const ev = ["77777777-7777-4777-8777-777777777777"];
    const { p, rows, log } = port({ evidence: ev });
    expect(await createProposal(p, call())).toEqual({ ok: true, proposalId: NEW_ID });
    expect(rows).toEqual([
      {
        shopId: SHOP,
        agentId: AGENT,
        runId: RUN,
        toolKey: "shop.apply_discount",
        input: INPUT,
        summary: `Give 10 percent off product ${PRODUCT}`,
        evidence: ev,
        ttlHours: 24,
      },
    ]);
    expect(log).toEqual(["lock", "twin", "count", `evidence:${MAX_PROPOSAL_EVIDENCE}`, "insert"]);
  });
  it("refuses a tool that can never be a proposal, before it touches the database", async () => {
    const { p, log } = port();
    expect(
      await createProposal(p, call({ tool: fakeSensitiveTool({ key: "refund.request_bulk" }) })),
    ).toEqual({ ok: false, reason: "not_proposable" });
    expect(
      await createProposal(
        p,
        call({ tool: fakeSensitiveTool({ requiredPermission: "refunds.approve" }) }),
      ),
    ).toEqual({ ok: false, reason: "not_proposable" });
    expect(log).toEqual([]);
  });
  it("refuses an input that holds free text, before it touches the database", async () => {
    const { p, log } = port();
    expect(
      await createProposal(p, call({ input: { ...INPUT, note: "Call Ali Khan about this" } })),
    ).toEqual({ ok: false, reason: "input_not_allowed" });
    expect(await createProposal(p, call({ input: "x" }))).toEqual({
      ok: false,
      reason: "input_not_allowed",
    });
    expect(log).toEqual([]);
  });
  it("refuses when the tool cannot write a usable summary", async () => {
    const { p, log } = port();
    expect(
      await createProposal(p, call({ tool: fakeSensitiveTool({ summarize: () => "" }) })),
    ).toEqual({ ok: false, reason: "summary_invalid" });
    expect(
      await createProposal(
        p,
        call({
          tool: fakeSensitiveTool({
            summarize: () => {
              throw new Error("x");
            },
          }),
        }),
      ),
    ).toEqual({ ok: false, reason: "summary_invalid" });
    expect(log).toEqual([]);
  });
  it("refuses a second waiting proposal with the same tool and input", async () => {
    const { p, rows } = port({ twin: true });
    expect(await createProposal(p, call())).toEqual({ ok: false, reason: "proposal_exists" });
    expect(rows).toEqual([]);
  });
  it("refuses at the cap of waiting proposals for the shop, and allows one below it", async () => {
    expect(await createProposal(port({ open: MAX_OPEN_PROPOSALS_PER_SHOP }).p, call())).toEqual({
      ok: false,
      reason: "proposals_full",
    });
    expect(await createProposal(port({ open: MAX_OPEN_PROPOSALS_PER_SHOP - 1 }).p, call())).toEqual(
      { ok: true, proposalId: NEW_ID },
    );
  });
  it("takes the shop lock before it counts, so the cap holds under concurrency", async () => {
    const { p, log } = port();
    await createProposal(p, call());
    expect(log.indexOf("lock")).toBeLessThan(log.indexOf("count"));
    expect(log.indexOf("lock")).toBeLessThan(log.indexOf("twin"));
  });
  it("never stores more than 20 evidence ids even if the port returns more", async () => {
    const many = Array.from(
      { length: 30 },
      (_, i) => `77777777-7777-4777-8777-${String(i).padStart(12, "0")}`,
    );
    const { p, rows } = port({ evidence: many });
    await createProposal(p, call());
    expect(rows[0]!.evidence).toHaveLength(20);
  });
  it("lets a failing database call throw (the executor then rolls back the whole call)", async () => {
    const { p } = port();
    p.insert = async () => {
      throw new Error("db down");
    };
    await expect(createProposal(p, call())).rejects.toThrow("db down");
  });
});
