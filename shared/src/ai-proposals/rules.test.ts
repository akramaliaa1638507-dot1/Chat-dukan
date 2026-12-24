import { describe, expect, it } from "vitest";
import type { ProposalItem } from "../schemas/ai-proposals.js";
import {
  PROPOSAL_INPUT_MAX_LINES,
  PROPOSAL_INPUT_MAX_VALUE,
  canDecideProposals,
  failureReasonKey,
  inputLines,
  isWaiting,
  splitProposals,
} from "./rules.js";

const base: ProposalItem = {
  id: "a0000000-0000-4000-8000-0000000000a1",
  tool_key: "shop.apply_discount",
  summary: "Give 10 percent",
  status: "proposed",
  status_reason: null,
  input: {},
  agent_id: "a0000000-0000-4000-8000-0000000000b1",
  run_id: "a0000000-0000-4000-8000-0000000000c1",
  evidence_count: 0,
  decided_by: null,
  decided_at: null,
  executed_at: null,
  created_at: "2026-12-03T10:00:00.000Z",
  expires_at: "2026-12-04T10:00:00.000Z",
  expired: false,
};
const p = (over: Partial<ProposalItem>): ProposalItem => ({ ...base, ...over });

describe("isWaiting", () => {
  it("is true only for a proposed one that is not past its time", () => {
    expect(isWaiting(p({}))).toBe(true);
    expect(isWaiting(p({ expired: true }))).toBe(false);
    for (const status of [
      "approved",
      "rejected",
      "expired",
      "executing",
      "executed",
      "failed",
      "cancelled",
    ] as const)
      expect(isWaiting(p({ status })), status).toBe(false);
  });
});

describe("splitProposals", () => {
  it("puts the waiting ones first-to-expire first and the rest as history, newest first", () => {
    const items = [
      p({ id: "w2", expires_at: "2026-12-05T00:00:00.000Z" }),
      p({ id: "h1", status: "executed", created_at: "2026-12-01T00:00:00.000Z" }),
      p({ id: "w1", expires_at: "2026-12-04T00:00:00.000Z" }),
      p({ id: "h2", status: "rejected", created_at: "2026-12-02T00:00:00.000Z" }),
      p({ id: "h3", expired: true, created_at: "2026-11-30T00:00:00.000Z" }),
    ];
    const { waiting, history } = splitProposals(items);
    expect(waiting.map((x) => x.id)).toEqual(["w1", "w2"]);
    expect(history.map((x) => x.id)).toEqual(["h2", "h1", "h3"]);
  });
  it("does not change the list it was given", () => {
    const items = [
      p({ id: "b", expires_at: "2026-12-05T00:00:00.000Z" }),
      p({ id: "a", expires_at: "2026-12-04T00:00:00.000Z" }),
    ];
    splitProposals(items);
    expect(items.map((x) => x.id)).toEqual(["b", "a"]);
  });
  it("an empty list is two empty lists", () => {
    expect(splitProposals([])).toEqual({ waiting: [], history: [] });
  });
});

describe("canDecideProposals", () => {
  it("needs ai.approve; ai.use alone is not enough", () => {
    expect(canDecideProposals(["ai.use", "ai.approve"])).toBe(true);
    expect(canDecideProposals(["ai.use", "ai.manage"])).toBe(false);
    expect(canDecideProposals([])).toBe(false);
  });
});

describe("failureReasonKey", () => {
  it("keeps a known code and turns anything else into other", () => {
    expect(failureReasonKey("execution_lost")).toBe("execution_lost");
    expect(failureReasonKey("approver_lost_permission")).toBe("approver_lost_permission");
    expect(failureReasonKey("something_new")).toBe("other");
    expect(failureReasonKey("")).toBe("other");
    expect(failureReasonKey(null)).toBe("other");
  });
});

describe("inputLines", () => {
  it("shows every value as text", () => {
    expect(inputLines({ product_id: "x", percent: 10, notify: true, tags: [1, 2] })).toEqual([
      { name: "product_id", value: "x" },
      { name: "percent", value: "10" },
      { name: "notify", value: "true" },
      { name: "tags", value: "[1,2]" },
    ]);
  });
  it("cuts long values and long lists", () => {
    const long = inputLines({ a: "x".repeat(PROPOSAL_INPUT_MAX_VALUE + 50) })[0]!;
    expect(long.value).toHaveLength(PROPOSAL_INPUT_MAX_VALUE + 3);
    expect(long.value.endsWith("...")).toBe(true);
    const many = Object.fromEntries(
      Array.from({ length: PROPOSAL_INPUT_MAX_LINES + 5 }, (_x, i) => [`k${i}`, i]),
    );
    expect(inputLines(many)).toHaveLength(PROPOSAL_INPUT_MAX_LINES);
  });
  it("an undefined value becomes an empty text, not the word undefined", () => {
    expect(inputLines({ a: undefined })).toEqual([{ name: "a", value: "" }]);
  });
});
