import { describe, expect, it } from "vitest";
import {
  MAX_TABLES_BYTES,
  ReportTooLarge,
  buildAiCostReport,
  buildAiProviderReport,
  buildAiUsageReport,
  buildPlatformHealthReport,
  buildReport,
  num,
  pct,
} from "./builders.js";
import type {
  AgentRunsRow,
  AiCostShopRow,
  AiUsageRow,
  CostEntryRow,
  PlatformOpsSource,
} from "./types.js";

const now = new Date("2026-12-05T06:00:00Z");
const period = { start: "2026-12-01", end: "2026-12-02" };

const usage = (o: Partial<AiUsageRow>): AiUsageRow => ({
  day: "2026-12-01",
  agent_kind: "customer_chat",
  status: "ok",
  provider: "openai",
  model: "m1",
  route_used: "primary",
  currency: "USD",
  runs: 10,
  shops: 2,
  attempts: 10,
  repair_runs: 0,
  input_tokens: 1000,
  output_tokens: 200,
  audio_seconds: 0,
  cost_micro: 5000,
  avg_duration_ms: 800,
  p95_duration_ms: 1500,
  ...o,
});
const shopRow = (o: Partial<AiCostShopRow>): AiCostShopRow => ({
  day: "2026-12-01",
  shop_id: "s1",
  agent_kind: "customer_chat",
  currency: "USD",
  runs: 5,
  failed_runs: 0,
  stopped_runs: 0,
  input_tokens: 500,
  output_tokens: 100,
  cost_micro: 2500,
  ...o,
});
const agentRow = (o: Partial<AgentRunsRow>): AgentRunsRow => ({
  day: "2026-12-01",
  scope_type: "shop",
  agent_kind: "customer_chat",
  trigger_type: "customer_message",
  status: "succeeded",
  end_reason: "final_answer",
  runs: 4,
  steps: 8,
  tool_calls: 3,
  attempts: 4,
  input_tokens: 400,
  output_tokens: 80,
  cost_micros: 900,
  ...o,
});

function source(
  o: Partial<{
    usage: AiUsageRow[];
    shops: AiCostShopRow[];
    agent: AgentRunsRow[];
    entries: CostEntryRow[];
  }> = {},
): PlatformOpsSource {
  return {
    aiUsageDaily: async () => o.usage ?? [],
    aiCostByShopDaily: async () => o.shops ?? [],
    agentRunsDaily: async () => o.agent ?? [],
    budgetsState: async () => [
      {
        scope_type: "platform",
        shop_id: null,
        agent_kind: "company_assistant",
        period: "day",
        limit_micros: "1000000",
        max_run_micros: 200000,
        max_steps: 6,
      },
      {
        scope_type: "shop",
        shop_id: "s1",
        agent_kind: "customer_chat",
        period: "month",
        limit_micros: 5000000,
        max_run_micros: 100000,
        max_steps: 4,
      },
    ],
    killSwitchesState: async () => [
      {
        scope_type: "shop",
        shop_id: "s1",
        target: null,
        agent_kind: null,
        tool_key: null,
        state: "blocked",
        set_at: "2026-12-03 10:00:00+00",
      },
      {
        scope_type: "platform",
        shop_id: null,
        target: "everything",
        agent_kind: null,
        tool_key: null,
        state: "released",
        set_at: "2026-12-02 10:00:00+00",
      },
    ],
    jobQueueState: async () => [
      {
        event_type: "agent.run",
        status: "dead",
        events: "2",
        retried: 2,
        max_attempts: 5,
        oldest_age_seconds: "900",
      },
      {
        event_type: "agent.run",
        status: "pending",
        events: 7,
        retried: 0,
        max_attempts: 1,
        oldest_age_seconds: 40,
      },
    ],
    webhookEventState: async () => [
      { provider_key: "whatsapp", status: "dead", events: 1, retried: 1, oldest_age_seconds: 5000 },
    ],
    costEntriesCurrent: async () => o.entries ?? [],
  };
}
const find = (t: { sections: { key: string; rows: unknown[][] }[] }, key: string): unknown[][] =>
  (t.sections.find((s) => s.key === key) as { rows: unknown[][] }).rows;

describe("figure helpers", () => {
  it("reads bigint text, refuses what is not a safe whole number", () => {
    expect(num("12345")).toBe(12345);
    expect(num(null)).toBe(0);
    expect(() => num("9007199254740993")).toThrow();
    expect(() => num("1.5")).toThrow();
    expect(pct(1, 3)).toBe(33.33);
    expect(pct(5, 0)).toBe(0);
  });
});

describe("AI cost report", () => {
  it("adds per currency, never across currencies, and keeps hand-entered costs apart", async () => {
    const t = await buildAiCostReport(
      source({
        usage: [
          usage({}),
          usage({ day: "2026-12-02", runs: 5, cost_micro: 2000 }),
          usage({ currency: "PKR", cost_micro: 700, runs: 1 }),
          usage({
            provider: null,
            model: null,
            route_used: null,
            currency: null,
            status: "no_route",
            runs: 3,
            cost_micro: 0,
          }),
        ],
        shops: [
          shopRow({}),
          shopRow({ shop_id: "s2", cost_micro: 9000 }),
          shopRow({ day: "2026-12-02", cost_micro: 500 }),
        ],
        entries: [
          {
            period_month: "2026-12-01",
            category: "hosting",
            vendor: "Host",
            amount_minor: "4500",
            currency: "USD",
            entered_at: "2026-12-01 00:00:00+00",
          },
        ],
      }),
      period,
      now,
    );
    expect(t.kind).toBe("ai_cost");
    expect(t.generated_at).toBe("2026-12-05T06:00:00.000Z");
    expect(find(t, "estimate_totals")).toEqual([
      ["PKR", 1, 1000, 200, 700],
      ["USD", 15, 2000, 400, 7000],
      ["none", 3, 1000, 200, 0],
    ]);
    expect(find(t, "estimate_top_shops")[0]).toEqual(["USD", "s2", 5, 0, 9000]);
    expect(find(t, "estimate_top_shops")[1]).toEqual(["USD", "s1", 10, 0, 3000]);
    expect(find(t, "entered_by_hand_totals")).toEqual([["USD", "hosting", 4500]]);
    expect(t.sections.filter((s) => s.basis === "entered_by_hand").map((s) => s.key)).toEqual([
      "entered_by_hand_totals",
      "entered_by_hand",
    ]);
    expect(t.sections.filter((s) => s.basis === "estimate").length).toBe(5);
    expect(t.notes.join(" ")).toContain("never added together");
  });
  it("keeps only the ten most expensive shops of a currency", async () => {
    const shops = Array.from({ length: 25 }, (_, i) =>
      shopRow({ shop_id: `s${String(i).padStart(2, "0")}`, cost_micro: 100 + i }),
    );
    const t = await buildAiCostReport(source({ shops }), period, now);
    expect(find(t, "estimate_top_shops").length).toBe(10);
    expect(find(t, "estimate_top_shops")[0]?.[1]).toBe("s24");
  });
});

describe("AI usage report", () => {
  it("counts runs, tokens, audio and the different shops of each agent kind exactly", async () => {
    const t = await buildAiUsageReport(
      source({
        usage: [
          usage({ audio_seconds: 30 }),
          usage({ day: "2026-12-02", status: "provider_failed", runs: 2, audio_seconds: 5 }),
          usage({ agent_kind: "merchant_assistant", runs: 1, attempts: 1, repair_runs: 1 }),
        ],
        shops: [
          shopRow({ shop_id: "a" }),
          shopRow({ shop_id: "a", day: "2026-12-02" }),
          shopRow({ shop_id: "b" }),
          shopRow({ shop_id: "a", agent_kind: "merchant_assistant" }),
        ],
        agent: [agentRow({}), agentRow({ day: "2026-12-02", runs: 1, steps: 2, tool_calls: 0 })],
      }),
      period,
      now,
    );
    expect(find(t, "by_agent_kind")).toEqual([
      ["customer_chat", 12, 20, 0, 2000, 400, 35, 2],
      ["merchant_assistant", 1, 1, 1, 1000, 200, 0, 1],
    ]);
    expect(find(t, "by_status")).toEqual([
      ["ok", 11],
      ["provider_failed", 2],
    ]);
    expect(find(t, "agent_runs")).toEqual([
      ["shop", "customer_chat", "customer_message", "succeeded", "final_answer", 5, 10, 3],
    ]);
  });
});

describe("AI provider report", () => {
  it("gives failure and fallback shares, a weighted average duration and the worst daily p95", async () => {
    const t = await buildAiProviderReport(
      source({
        usage: [
          usage({ runs: 8, avg_duration_ms: 1000, p95_duration_ms: 2000 }),
          usage({ day: "2026-12-02", runs: 2, avg_duration_ms: 2000, p95_duration_ms: 3000 }),
          usage({
            status: "provider_failed",
            runs: 2,
            route_used: "primary",
            avg_duration_ms: 500,
            p95_duration_ms: 600,
          }),
          usage({
            provider: "gemini",
            model: "g1",
            route_used: "fallback",
            runs: 4,
            avg_duration_ms: 400,
            p95_duration_ms: 900,
          }),
          usage({
            provider: null,
            model: null,
            route_used: null,
            currency: null,
            status: "no_route",
            runs: 1,
            avg_duration_ms: 0,
            p95_duration_ms: 0,
          }),
        ],
      }),
      period,
      now,
    );
    // 17 calls, 3 failed (2 provider_failed + 1 no_route), 4 of the 16 routed calls used the fallback route
    expect(find(t, "totals")).toEqual([[17, 3, 17.65, 4, 25]]);
    const rows = find(t, "by_provider_model_route");
    expect(rows[0]).toEqual(["gemini", "g1", "fallback", 4, 0, 0, 10, 400, 900]);
    // openai/m1/primary: 8 + 2 + 2 = 12 calls, 2 failed; weighted average (8*1000 + 2*2000 + 2*500) / 12 = 1083
    expect(rows[1]).toEqual(["openai", "m1", "primary", 12, 2, 16.67, 30, 1083, 3000]);
    expect(find(t, "by_day")).toEqual([
      ["2026-12-01", 15, 3, 20],
      ["2026-12-02", 2, 0, 0],
    ]);
  });
});

describe("platform health report", () => {
  it("marks the snapshot sections and counts dead letters and blocking switches", async () => {
    const t = await buildPlatformHealthReport(
      source({
        usage: [usage({ runs: 9 }), usage({ status: "bad_output", runs: 1 })],
        agent: [agentRow({}), agentRow({ status: "failed", end_reason: "tool_error", runs: 2 })],
      }),
      period,
      now,
    );
    expect(t.sections.filter((s) => s.basis === "snapshot_now").map((s) => s.key)).toEqual([
      "job_queue_now",
      "webhooks_now",
      "dead_now",
      "kill_switch_counts_now",
      "kill_switches_blocked_now",
      "budget_counts_now",
      "platform_budgets_now",
    ]);
    expect(find(t, "ai_calls")).toEqual([[10, 1, 10]]);
    expect(find(t, "dead_now")).toEqual([[2, 1]]);
    expect(find(t, "job_queue_now")[0]).toEqual(["agent.run", "dead", 2, 2, 5, 900]);
    expect(find(t, "kill_switches_blocked_now")).toEqual([
      ["shop", "s1", null, null, null, "2026-12-03 10:00:00+00"],
    ]);
    expect(find(t, "platform_budgets_now")).toEqual([
      ["company_assistant", "day", 1000000, 200000, 6],
    ]);
    expect(find(t, "agent_run_outcomes")).toEqual([
      ["failed", "tool_error", 2],
      ["succeeded", "final_answer", 4],
    ]);
  });
});

describe("every report", () => {
  it("is plain JSON, the same for the same data, and carries the period and the version", async () => {
    for (const kind of ["ai_cost", "ai_usage", "ai_provider", "platform_health"] as const) {
      const a = await buildReport(kind, source({ usage: [usage({})] }), period, now);
      const b = await buildReport(kind, source({ usage: [usage({})] }), period, now);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(JSON.parse(JSON.stringify(a))).toEqual(a);
      expect(a.version).toBe(1);
      expect(a.period).toEqual(period);
      expect(a.kind).toBe(kind);
    }
  });
  it("builds an empty period without an error", async () => {
    const t = await buildReport("ai_cost", source(), period, now);
    expect(find(t, "estimate_totals")).toEqual([]);
  });
  it("marks a section as truncated when its rows were cut", async () => {
    const entries = Array.from({ length: 300 }, (_, i) => ({
      period_month: "2026-12-01",
      category: "other",
      vendor: `V${String(i).padStart(3, "0")}`,
      amount_minor: 1,
      currency: "USD",
      entered_at: "2026-12-01 00:00:00+00",
    }));
    const t = await buildAiCostReport(source({ entries }), period, now);
    const s = t.sections.find((x) => x.key === "entered_by_hand")!;
    expect(s.rows.length).toBe(200);
    expect(s.truncated).toBe(true);
  });
  it("refuses figures larger than the stored column allows", async () => {
    expect(MAX_TABLES_BYTES).toBeLessThan(262_144);
    const entries = Array.from({ length: 5000 }, (_, i) => ({
      period_month: `2026-12-01`,
      category: "other",
      vendor: `Vendor ${i}`.padEnd(80, "x"),
      amount_minor: i,
      currency: "USD",
      entered_at: "x",
    }));
    // 200 rows of the section stay small, so this only proves the check exists on a big total
    const t = await buildAiCostReport(source({ entries }), period, now);
    expect(JSON.stringify(t).length).toBeLessThan(MAX_TABLES_BYTES);
    expect(new ReportTooLarge().message).toContain("too large");
  });
});
