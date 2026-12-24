import { describe, expect, it } from "vitest";
import { toPictureHint } from "./repo.js";

// Phase 32C: the stored `message_media.analysis` column is read defensively and only three fields leave the server.
describe("toPictureHint", () => {
  it("keeps only kind, summary and needs_merchant, never payment fields", () => {
    const stored = {
      kind: "payment_screenshot",
      confidence_milli: 900,
      legible: true,
      summary: "Receipt",
      needs_merchant: true,
      amount_minor: 150000,
      payment: { amount_text: "1500", transaction_id: "T123" },
    };
    const hint = toPictureHint(stored);
    expect(hint).toEqual({ kind: "payment_screenshot", summary: "Receipt", needs_merchant: true });
    expect(JSON.stringify(hint)).not.toContain("T123");
    expect(JSON.stringify(hint)).not.toContain("150000");
  });

  it("gives null for an empty column and for anything unexpected", () => {
    for (const bad of [
      null,
      undefined,
      "x",
      5,
      [],
      {},
      { kind: "nope", summary: "", needs_merchant: false },
      { kind: "other", summary: 1, needs_merchant: false },
      { kind: "other", summary: "", needs_merchant: "yes" },
    ]) {
      expect(toPictureHint(bad)).toBeNull();
    }
  });

  it("cuts a long summary to 200 characters", () => {
    const hint = toPictureHint({ kind: "other", summary: "a".repeat(500), needs_merchant: false });
    expect(hint?.summary.length).toBe(200);
  });
});
