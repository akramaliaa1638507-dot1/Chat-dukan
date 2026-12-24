import { describe, expect, it } from "vitest";
import {
  AUTO_PAUSE_PREFIX,
  MICRO,
  buildBudgetRequest,
  formatMicro,
  microToInput,
  parseMoneyToMicro,
  switchViews,
} from "./logic.js";
import type { KillSwitch } from "../schemas/ai-limits.js";
import { flat } from "../flat-source.js";

describe("parseMoneyToMicro", () => {
  it("reads whole and decimal amounts exactly, up to 6 decimals", () => {
    expect(parseMoneyToMicro("5")).toBe(5 * MICRO);
    expect(parseMoneyToMicro("5.5")).toBe(5_500_000);
    expect(parseMoneyToMicro(" 0.000001 ")).toBe(1);
    expect(parseMoneyToMicro("0.1")).toBe(100_000);
    expect(parseMoneyToMicro("9007199254.740991")).toBe(9_007_199_254_740_991);
  });
  it("refuses everything else", () => {
    for (const bad of [
      "",
      "abc",
      "-1",
      "1e3",
      "1,5",
      "5.",
      ".5",
      "1.1234567",
      "1 000",
      "9999999999999",
      "9007199254.740992",
      "123456789012.123456",
    ])
      expect(parseMoneyToMicro(bad), bad).toBeNull();
  });
});

describe("microToInput", () => {
  it("is the inverse of parseMoneyToMicro without trailing zeros", () => {
    for (const v of [0, 1, 100_000, 5_000_000, 5_500_000, 12_345_678])
      expect(parseMoneyToMicro(microToInput(v))).toBe(v);
    expect(microToInput(5_000_000)).toBe("5");
    expect(microToInput(5_500_000)).toBe("5.5");
    expect(microToInput(1)).toBe("0.000001");
  });
});

describe("formatMicro", () => {
  it("shows normal units, with a currency when it is known and a plain number when not", () => {
    expect(formatMicro(5_500_000, "USD", "en-US")).toBe("$5.50");
    expect(formatMicro(5_500_000, null, "en-US")).toBe("5.50");
    expect(formatMicro(1, null, "en-US")).toBe("0.000001");
    expect(formatMicro(5_000_000, "not a code", "en-US")).toBe("5.00");
  });
});

describe("buildBudgetRequest", () => {
  const ok = {
    agent_kind: "customer_chat",
    period: "day",
    limit: "5",
    perCall: "0.5",
    steps: "5",
  } as const;
  it("builds the strict request in micro units", () => {
    expect(buildBudgetRequest(ok)).toEqual({
      ok: true,
      value: {
        agent_kind: "customer_chat",
        period: "day",
        limit_micros: 5_000_000,
        max_run_micros: 500_000,
        max_steps: 5,
      },
    });
  });
  it("names the first problem", () => {
    expect(buildBudgetRequest({ ...ok, limit: "x" })).toEqual({ ok: false, error: "money" });
    expect(buildBudgetRequest({ ...ok, perCall: "" })).toEqual({ ok: false, error: "money" });
    expect(buildBudgetRequest({ ...ok, perCall: "6" })).toEqual({
      ok: false,
      error: "per_call_above_limit",
    });
    for (const steps of ["0", "51", "", "2.5", "abc", "-1"])
      expect(buildBudgetRequest({ ...ok, steps }), steps).toEqual({ ok: false, error: "steps" });
    expect(buildBudgetRequest({ ...ok, steps: "50" })).toMatchObject({ ok: true });
  });
  it("a per call amount equal to the limit is allowed (the server rule is 'not above')", () => {
    expect(buildBudgetRequest({ ...ok, perCall: "5" })).toMatchObject({ ok: true });
  });
});

describe("switchViews", () => {
  const row = (
    agent_kind: KillSwitch["agent_kind"],
    state: KillSwitch["state"],
    reason: string,
  ): KillSwitch => ({
    id: "11111111-1111-4111-8111-111111111111",
    agent_kind,
    state,
    reason,
    set_at: "2026-11-22T10:00:00Z",
  });
  it("always gives three places in a fixed order, running when there is no row", () => {
    const v = switchViews([]);
    expect(v.map((x) => x.target)).toEqual(["all", "customer_chat", "merchant_assistant"]);
    expect(v.every((x) => !x.paused && !x.byItself && x.reason === "" && x.setAt === null)).toBe(
      true,
    );
  });
  it("a blocked row is paused, a released row is running", () => {
    const v = switchViews([
      row("customer_chat", "blocked", "stock count"),
      row("merchant_assistant", "released", "ok again"),
      row(null, "released", "x"),
    ]);
    expect(v[0]).toMatchObject({ paused: false, reason: "" });
    expect(v[1]).toMatchObject({
      target: "customer_chat",
      paused: true,
      byItself: false,
      reason: "stock count",
    });
    expect(v[2]).toMatchObject({ target: "merchant_assistant", paused: false, reason: "" });
  });
  it("a pause by the system is told apart by its reason", () => {
    const v = switchViews([
      row(
        "customer_chat",
        "blocked",
        `${AUTO_PAUSE_PREFIX} the AI call rate limit refused this agent many times in 10 minutes`,
      ),
    ]);
    expect(v[1]).toMatchObject({ paused: true, byItself: true });
  });
  it("the prefix matches the reason the worker writes", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      new URL("../../../backend/src/modules/ai/gateway/sql-ports.ts", import.meta.url),
      "utf8",
    );
    expect(flat(src)).toContain(flat(`AUTO_PAUSE_REASON = "${AUTO_PAUSE_PREFIX}`));
  });
});
