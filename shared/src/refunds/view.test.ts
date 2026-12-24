import { describe, expect, it } from "vitest";
import { REFUND_STATUSES } from "./states.js";
import {
  REFUND_FILTERS,
  REFUND_FILTER_STATUSES,
  actionNeedsReason,
  checkReason,
  refundActions,
  refundFilterQuery,
} from "./view.js";

const OK = ["payments.read", "refunds.approve"];

describe("refund filters (phase 128)", () => {
  it("every status is in exactly one filter, so no refund is hidden and none is shown twice", () => {
    const all = REFUND_FILTERS.flatMap((f) => [...REFUND_FILTER_STATUSES[f]]);
    expect([...all].sort()).toEqual([...REFUND_STATUSES].sort());
    expect(new Set(all).size).toBe(all.length);
  });
  it("the query value is the comma list the server takes", () => {
    expect(refundFilterQuery("waiting")).toBe("requested");
    expect(refundFilterQuery("approved")).toBe("approved,processing");
    expect(refundFilterQuery("closed")).toBe("rejected,failed");
  });
});

describe("refund buttons come from the state machine", () => {
  it("a waiting refund can be approved or rejected, in both modes", () => {
    expect(refundActions({ status: "requested", mode: "manual" }, OK)).toEqual([
      "approve",
      "reject",
    ]);
    expect(refundActions({ status: "requested", mode: "gateway" }, OK)).toEqual([
      "approve",
      "reject",
    ]);
  });
  it("an approved manual refund can be recorded as returned or failed", () => {
    expect(refundActions({ status: "approved", mode: "manual" }, OK)).toEqual(["complete", "fail"]);
  });
  it("an approved gateway refund can only be failed by the merchant; the provider completes it", () => {
    expect(refundActions({ status: "approved", mode: "gateway" }, OK)).toEqual(["fail"]);
  });
  it("a refund in progress or in a final state has no button", () => {
    for (const s of ["processing", "completed", "rejected", "failed"] as const)
      for (const m of ["manual", "gateway"] as const)
        expect(refundActions({ status: s, mode: m }, OK), `${s} ${m}`).toEqual([]);
  });
  it("without refunds.approve there is no button at all", () => {
    expect(refundActions({ status: "requested", mode: "manual" }, ["payments.read"])).toEqual([]);
    expect(refundActions({ status: "approved", mode: "manual" }, [])).toEqual([]);
  });
});

describe("reasons", () => {
  it("only reject and fail need a reason", () => {
    expect(
      ["approve", "reject", "complete", "fail"].filter((a) => actionNeedsReason(a as "approve")),
    ).toEqual(["reject", "fail"]);
  });
  it("a reason is 1 to 500 characters after trimming", () => {
    expect(checkReason("  customer did not ask  ")).toEqual({
      ok: true,
      reason: "customer did not ask",
    });
    expect(checkReason("")).toEqual({ ok: false });
    expect(checkReason("   ")).toEqual({ ok: false });
    expect(checkReason("a".repeat(500)).ok).toBe(true);
    expect(checkReason("a".repeat(501)).ok).toBe(false);
  });
});
