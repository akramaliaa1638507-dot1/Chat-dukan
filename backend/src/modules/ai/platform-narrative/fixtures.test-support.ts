import type { PlatformOpsSource, ReportTables } from "../platform-reports/index.js";

/** Phase 94 test helpers (not a test file): a small report and an empty source. */
export const SHOP_UUID = "22222222-2222-4222-8222-222222222222";

export const tables = (over: Partial<ReportTables> = {}): ReportTables => ({
  version: 1,
  kind: "ai_cost",
  period: { start: "2026-12-01", end: "2026-12-07" },
  generated_at: "2026-12-08T03:00:00.000Z",
  notes: ["AI cost is an estimate from token counts."],
  sections: [
    {
      key: "cost_by_day",
      title: "Cost by day",
      basis: "estimate",
      columns: ["day", "currency", "runs", "cost_micro", "failed_pct", "p95_duration_ms"],
      truncated: false,
      rows: [
        ["2026-12-01", "USD", 120, 1250500, 2.5, 840],
        ["2026-12-02", "USD", 98, 990000, 0, 910],
      ],
    },
    {
      key: "top_shops",
      title: "Top shops",
      basis: "estimate",
      columns: ["shop_id", "cost_micro"],
      truncated: false,
      rows: [[SHOP_UUID, 77777]],
    },
  ],
  ...over,
});

export const emptySource = (): PlatformOpsSource => ({
  aiUsageDaily: async () => [],
  aiCostByShopDaily: async () => [],
  agentRunsDaily: async () => [],
  budgetsState: async () => [],
  killSwitchesState: async () => [],
  jobQueueState: async () => [],
  webhookEventState: async () => [],
  costEntriesCurrent: async () => [],
});
