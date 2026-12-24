/** Phase 91 (old name 33D part 3): the shapes of the platform report builders (docs/05 section 9.7). Everything here is class A data. */
export const REPORT_KINDS = ["ai_cost", "ai_usage", "platform_health", "ai_provider"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** A period of whole UTC days, both ends included, as `YYYY-MM-DD`. */
export interface Period {
  start: string;
  end: string;
}

/** The database sends bigint columns as strings; a figure may arrive as either. */
export type Big = string | number | null;

// ---- the rows of the eight platform_ops views (migration 40), exactly their columns; nothing else can be asked for
export interface AiUsageRow {
  day: string;
  agent_kind: string;
  status: string;
  provider: string | null;
  model: string | null;
  route_used: string | null;
  currency: string | null;
  runs: Big;
  shops: Big;
  attempts: Big;
  repair_runs: Big;
  input_tokens: Big;
  output_tokens: Big;
  audio_seconds: Big;
  cost_micro: Big;
  avg_duration_ms: Big;
  p95_duration_ms: Big;
}
export interface AiCostShopRow {
  day: string;
  shop_id: string;
  agent_kind: string;
  currency: string | null;
  runs: Big;
  failed_runs: Big;
  stopped_runs: Big;
  input_tokens: Big;
  output_tokens: Big;
  cost_micro: Big;
}
export interface AgentRunsRow {
  day: string;
  scope_type: string;
  agent_kind: string;
  trigger_type: string;
  status: string;
  end_reason: string | null;
  runs: Big;
  steps: Big;
  tool_calls: Big;
  attempts: Big;
  input_tokens: Big;
  output_tokens: Big;
  cost_micros: Big;
}
export interface BudgetStateRow {
  scope_type: string;
  shop_id: string | null;
  agent_kind: string;
  period: string;
  limit_micros: Big;
  max_run_micros: Big;
  max_steps: Big;
}
export interface KillSwitchStateRow {
  scope_type: string;
  shop_id: string | null;
  target: string | null;
  agent_kind: string | null;
  tool_key: string | null;
  state: string;
  set_at: string;
}
export interface JobQueueRow {
  event_type: string;
  status: string;
  events: Big;
  retried: Big;
  max_attempts: Big;
  oldest_age_seconds: Big;
}
export interface WebhookStateRow {
  provider_key: string;
  status: string;
  events: Big;
  retried: Big;
  oldest_age_seconds: Big;
}
export interface CostEntryRow {
  period_month: string;
  category: string;
  vendor: string;
  amount_minor: Big;
  currency: string;
  entered_at: string;
}

/** What the builders read. The SQL implementation (`source.ts`) reads the eight views and nothing else; tests give plain arrays. */
export interface PlatformOpsSource {
  aiUsageDaily(p: Period): Promise<AiUsageRow[]>;
  aiCostByShopDaily(p: Period): Promise<AiCostShopRow[]>;
  agentRunsDaily(p: Period): Promise<AgentRunsRow[]>;
  budgetsState(): Promise<BudgetStateRow[]>;
  killSwitchesState(): Promise<KillSwitchStateRow[]>;
  jobQueueState(): Promise<JobQueueRow[]>;
  webhookEventState(): Promise<WebhookStateRow[]>;
  costEntriesCurrent(p: Period): Promise<CostEntryRow[]>;
}

export type Cell = string | number | null;
/** estimate: AI cost from token counts times a price table, not an invoice. entered_by_hand: typed by a person. snapshot_now: how things stand at `generated_at`, not figures of the period. */
export type Basis = "period_figures" | "estimate" | "entered_by_hand" | "snapshot_now";
export interface Section {
  key: string;
  title: string;
  basis: Basis;
  columns: string[];
  rows: Cell[][];
  truncated: boolean;
}
/** What is stored in `platform_reports.tables` (a JSON object, at most 256 KB). The narrative may only repeat figures found in `sections`. */
export interface ReportTables {
  version: 1;
  kind: ReportKind;
  period: Period;
  generated_at: string;
  notes: string[];
  sections: Section[];
}
