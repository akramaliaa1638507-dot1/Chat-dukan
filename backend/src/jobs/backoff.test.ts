import { describe, expect, it } from "vitest";
import { backoffSeconds } from "../webhooks/inbox.js";
import { DEFAULT_RETRY, assertRetryPolicy, retryDelaySeconds } from "./backoff.js";
import { PermanentJobError, RetryLaterError, safeErrorMessage } from "./errors.js";

describe("retryDelaySeconds", () => {
  it("doubles from the base up to the cap, with jitter of at most 20%", () => {
    const p = { maxAttempts: 8, baseSeconds: 10, capSeconds: 100 };
    expect([1, 2, 3, 4, 5, 6].map((a) => retryDelaySeconds(p, a, () => 0))).toEqual([
      10, 20, 40, 80, 100, 100,
    ]);
    expect(retryDelaySeconds(p, 1, () => 1)).toBe(12);
  });
  it("never exceeds one day", () => {
    expect(
      retryDelaySeconds({ maxAttempts: 8, baseSeconds: 86_400, capSeconds: 86_400 }, 9, () => 1),
    ).toBe(86_400);
  });
  it("gives the same numbers as the webhook inbox when given its policy", () => {
    const webhook = { maxAttempts: 10, baseSeconds: 15, capSeconds: 6 * 3600 };
    for (const a of [1, 2, 5, 10, 20])
      expect(retryDelaySeconds(webhook, a, () => 0)).toBe(backoffSeconds(a, () => 0));
  });
});

describe("assertRetryPolicy", () => {
  it("accepts the default and refuses nonsense", () => {
    expect(() => assertRetryPolicy(DEFAULT_RETRY, "x")).not.toThrow();
    expect(() =>
      assertRetryPolicy({ maxAttempts: 0, baseSeconds: 1, capSeconds: 1 }, "x"),
    ).toThrow();
    expect(() =>
      assertRetryPolicy({ maxAttempts: 3, baseSeconds: 10, capSeconds: 5 }, "x"),
    ).toThrow();
    expect(() =>
      assertRetryPolicy({ maxAttempts: 3, baseSeconds: 1.5, capSeconds: 5 }, "x"),
    ).toThrow();
  });
});

describe("safeErrorMessage", () => {
  it("replaces e-mail addresses and long digit runs and caps the length", () => {
    const m = safeErrorMessage(new Error("send to ali@example.com or +92 300 1234567 failed"));
    expect(m).not.toContain("ali@example.com");
    expect(m).not.toContain("1234567");
    expect(safeErrorMessage(new Error("x".repeat(1000))).length).toBeLessThanOrEqual(300);
  });
  it("handles a thrown string and keeps the error name", () => {
    expect(safeErrorMessage("boom")).toBe("Error: boom");
    expect(safeErrorMessage(new PermanentJobError("bad"))).toBe("PermanentJobError: bad");
  });
  it("RetryLaterError carries the wait", () => {
    expect(new RetryLaterError("slow down", 30).retryAfterSeconds).toBe(30);
  });
});
