import type {
  Big,
  Cell,
  Period,
  PlatformOpsSource,
  ReportKind,
  ReportTables,
  Section,
} from "./types.js";

/** Phase 91 (old name 33D part 3): the BACKEND builds the figures of the four reports (docs/05 section 9.7 items 3 to 5). No model is involved here. */

/** The stored figures stay well under the 256 KB of the column (migration 39). */
export const MAX_TABLES_BYTES = 200_000;
const FAILED = new Set(["provider_failed", "bad_output", "no_route"]);

export class ReportTooLarge extends Error {
  constructor() {
    super("report figures are too large");
  }
}

/** A figure from a bigint column. An unsafe or fractional value is refused rather than rounded: a wrong number in a report is worse than no report. */
export function num(v: Big | undefined): number {
  if (v === null || v === undefined) return 0;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isSafeInteger(n)) throw new Error("report figure is not a safe whole number");
  return n;
}
/** A percentage with two decimals; zero when there is nothing to divide. */
export function pct(part: number, total: number): number {
  return total === 0 ? 0 : Math.round((part * 10_000) / total) / 100;
}
const cur = (c: string | null): string => c ?? "none";
const txt = (s: string | null): string => s ?? "none";

interface Group {
  key: string[];
  v: number[];
}
/** Adds the number vectors of every row with the same key. Sorted by key, so the same data always gives the same report. */
function group<R>(rows: R[], keyOf: (r: R) => string[], valOf: (r: R) => number[]): Group[] {
  const map = new Map<string, Group>();
  for (const r of rows) {
    const key = keyOf(r);
    const id = JSON.stringify(key);
    const vals = valOf(r);
    const g = map.get(id);
    if (!g) map.set(id, { key, v: [...vals] });
    else
      vals.forEach((x, i) => {
        g.v[i] = (g.v[i] ?? 0) + x;
      });
  }
  return [...map.values()].sort((a, b) => byCode(a.key.join("\u0000"), b.key.join("\u0000")));
}
/** Plain code unit order: the same on every machine and every locale (localeCompare would not be). */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const cells = (g: Group): Cell[] => [...g.key, ...g.v];

function section(
  key: string,
  title: string,
  basis: Section["basis"],
  columns: string[],
  rows: Cell[][],
  max = 200,
): Section {
  return { key, title, basis, columns, rows: rows.slice(0, max), truncated: rows.length > max };
}

function finish(
  kind: ReportKind,
  period: Period,
  now: Date,
  notes: string[],
  sections: Section[],
): ReportTables {
  const tables: ReportTables = {
    version: 1,
    kind,
    period,
    generated_at: now.toISOString(),
    notes,
    sections,
  };
  if (Buffer.byteLength(JSON.stringify(tables), "utf8") > MAX_TABLES_BYTES)
    throw new ReportTooLarge();
  return tables;
}

const COST_NOTE =
  "AI cost is an estimate from token counts times a price table (prices unverified), not a provider invoice. Amounts are in millionths of the currency. Currencies are never added together.";

// ---------------------------------------------------------------- 1. AI cost
export async function buildAiCostReport(
  src: PlatformOpsSource,
  period: Period,
  now: Date,
): Promise<ReportTables> {
  const [usage, shops, entries] = await Promise.all([
    src.aiUsageDaily(period),
    src.aiCostByShopDaily(period),
    src.costEntriesCurrent(period),
  ]);
  const totals = group(
    usage,
    (r) => [cur(r.currency)],
    (r) => [num(r.runs), num(r.input_tokens), num(r.output_tokens), num(r.cost_micro)],
  );
  const byKind = group(
    usage,
    (r) => [r.agent_kind, cur(r.currency)],
    (r) => [num(r.runs), num(r.cost_micro)],
  );
  const byModel = group(
    usage,
    (r) => [txt(r.provider), txt(r.model), cur(r.currency)],
    (r) => [num(r.runs), num(r.cost_micro)],
  );
  const byDay = group(
    usage,
    (r) => [r.day, cur(r.currency)],
    (r) => [num(r.runs), num(r.cost_micro)],
  );
  // The most expensive shops per currency. A shop id is an identifier, not a name; no other shop data is in the view.
  const perShop = group(
    shops,
    (r) => [cur(r.currency), r.shop_id],
    (r) => [num(r.runs), num(r.failed_runs), num(r.cost_micro)],
  );
  const top = [...new Set(perShop.map((g) => g.key[0] as string))].flatMap((c) =>
    perShop
      .filter((g) => g.key[0] === c)
      .sort(
        (a, b) => (b.v[2] ?? 0) - (a.v[2] ?? 0) || byCode(a.key[1] as string, b.key[1] as string),
      )
      .slice(0, 10),
  );
  // Hand-entered costs: their own section, by category, never merged into the estimates above.
  const hand = group(
    entries,
    (r) => [r.period_month, r.category, r.vendor, r.currency],
    (r) => [num(r.amount_minor)],
  );
  const handTotals = group(
    entries,
    (r) => [r.currency, r.category],
    (r) => [num(r.amount_minor)],
  );
  return finish(
    "ai_cost",
    period,
    now,
    [
      COST_NOTE,
      "Hand-entered costs are in their own sections, in minor units of their currency (for example cents), and are not part of any AI estimate. Months are whole months that the period touches.",
      "Calls of the platform Company AI itself (agent kind company_assistant) are in these figures; they have no shop and so never appear in the per-shop section.",
    ],
    [
      section(
        "estimate_totals",
        "AI cost estimate, total by currency",
        "estimate",
        ["currency", "runs", "input_tokens", "output_tokens", "cost_micro"],
        totals.map(cells),
      ),
      section(
        "estimate_by_agent_kind",
        "AI cost estimate by agent kind",
        "estimate",
        ["agent_kind", "currency", "runs", "cost_micro"],
        byKind.map(cells),
      ),
      section(
        "estimate_by_model",
        "AI cost estimate by provider and model",
        "estimate",
        ["provider", "model", "currency", "runs", "cost_micro"],
        byModel.map(cells),
      ),
      section(
        "estimate_by_day",
        "AI cost estimate by UTC day",
        "estimate",
        ["day", "currency", "runs", "cost_micro"],
        byDay.map(cells),
        400,
      ),
      section(
        "estimate_top_shops",
        "Ten most expensive shops per currency (estimate)",
        "estimate",
        ["currency", "shop_id", "runs", "failed_runs", "cost_micro"],
        top.map(cells),
        60,
      ),
      section(
        "entered_by_hand_totals",
        "Hand-entered costs, total by currency and category",
        "entered_by_hand",
        ["currency", "category", "amount_minor"],
        handTotals.map(cells),
      ),
      section(
        "entered_by_hand",
        "Hand-entered costs, every current entry",
        "entered_by_hand",
        ["month", "category", "vendor", "currency", "amount_minor"],
        hand.map(cells),
      ),
    ],
  );
}

// ---------------------------------------------------------------- 2. AI usage
export async function buildAiUsageReport(
  src: PlatformOpsSource,
  period: Period,
  now: Date,
): Promise<ReportTables> {
  const [usage, agent, shops] = await Promise.all([
    src.aiUsageDaily(period),
    src.agentRunsDaily(period),
    src.aiCostByShopDaily(period),
  ]);
  const byKind = group(
    usage,
    (r) => [r.agent_kind],
    (r) => [
      num(r.runs),
      num(r.attempts),
      num(r.repair_runs),
      num(r.input_tokens),
      num(r.output_tokens),
      num(r.audio_seconds),
    ],
  );
  // Distinct shops can not be added up from daily rows (a shop seen on two days would count twice), so they are counted from the per-shop view.
  const shopSets = new Map<string, Set<string>>();
  for (const r of shops) {
    const set = shopSets.get(r.agent_kind) ?? new Set<string>();
    set.add(r.shop_id);
    shopSets.set(r.agent_kind, set);
  }
  const kindRows = byKind.map((g) => [...cells(g), shopSets.get(g.key[0] as string)?.size ?? 0]);
  const byStatus = group(
    usage,
    (r) => [r.status],
    (r) => [num(r.runs)],
  );
  const byDay = group(
    usage,
    (r) => [r.day],
    (r) => [num(r.runs), num(r.input_tokens), num(r.output_tokens)],
  );
  const agentRuns = group(
    agent,
    (r) => [r.scope_type, r.agent_kind, r.trigger_type, r.status, txt(r.end_reason)],
    (r) => [num(r.runs), num(r.steps), num(r.tool_calls)],
  );
  return finish(
    "ai_usage",
    period,
    now,
    [
      "Figures of the period, by UTC day. `active_shops` is the number of different shops that had at least one AI call of that agent kind in the period.",
      "`audio_seconds` is the length of voice notes sent to the model.",
    ],
    [
      section(
        "by_agent_kind",
        "AI calls by agent kind",
        "period_figures",
        [
          "agent_kind",
          "runs",
          "attempts",
          "repair_runs",
          "input_tokens",
          "output_tokens",
          "audio_seconds",
          "active_shops",
        ],
        kindRows,
      ),
      section(
        "by_status",
        "AI calls by outcome",
        "period_figures",
        ["status", "runs"],
        byStatus.map(cells),
      ),
      section(
        "by_day",
        "AI calls by UTC day",
        "period_figures",
        ["day", "runs", "input_tokens", "output_tokens"],
        byDay.map(cells),
        400,
      ),
      section(
        "agent_runs",
        "Agent runs by scope, kind, trigger, outcome and end reason",
        "period_figures",
        [
          "scope_type",
          "agent_kind",
          "trigger_type",
          "status",
          "end_reason",
          "runs",
          "steps",
          "tool_calls",
        ],
        agentRuns.map(cells),
        120,
      ),
    ],
  );
}

// ---------------------------------------------------------------- 3. AI provider health
export async function buildAiProviderReport(
  src: PlatformOpsSource,
  period: Period,
  now: Date,
): Promise<ReportTables> {
  const usage = await src.aiUsageDaily(period);
  const failed = (r: { status: string; runs: Big }): number =>
    FAILED.has(r.status) ? num(r.runs) : 0;
  const sum = (f: (r: (typeof usage)[number]) => number): number =>
    usage.reduce((a, r) => a + f(r), 0);
  const runs = sum((r) => num(r.runs));
  const failedRuns = sum(failed);
  const fallbackRuns = sum((r) => (r.route_used === "fallback" ? num(r.runs) : 0));
  const withRoute = sum((r) => (r.route_used ? num(r.runs) : 0));
  // Duration: an average weighted by runs is exact; a 95th percentile can not be merged over days, so the report gives the worst day.
  const rows = group(
    usage.filter((r) => r.provider !== null),
    (r) => [txt(r.provider), txt(r.model), txt(r.route_used)],
    (r) => [num(r.runs), failed(r), num(r.attempts), num(r.runs) * num(r.avg_duration_ms)],
  );
  const worstP95 = new Map<string, number>();
  for (const r of usage) {
    const k = JSON.stringify([txt(r.provider), txt(r.model), txt(r.route_used)]);
    worstP95.set(k, Math.max(worstP95.get(k) ?? 0, num(r.p95_duration_ms)));
  }
  const providerRows: Cell[][] = rows.map((g) => {
    const [n = 0, f = 0, att = 0, dur = 0] = g.v;
    return [
      ...g.key,
      n,
      f,
      pct(f, n),
      att,
      n === 0 ? 0 : Math.round(dur / n),
      worstP95.get(JSON.stringify(g.key)) ?? 0,
    ];
  });
  const byStatus = group(
    usage,
    (r) => [r.status],
    (r) => [num(r.runs)],
  );
  const byDay = group(
    usage,
    (r) => [r.day],
    (r) => [num(r.runs), failed(r)],
  ).map((g) => [...g.key, g.v[0] ?? 0, g.v[1] ?? 0, pct(g.v[1] ?? 0, g.v[0] ?? 0)] as Cell[]);
  return finish(
    "ai_provider",
    period,
    now,
    [
      "A failed call is one that ended `provider_failed`, `bad_output` or `no_route`. `fallback` is a call served by the second provider route.",
      "`avg_duration_ms` is weighted by calls; `worst_daily_p95_ms` is the highest of the daily 95th percentiles (percentiles of several days can not be merged).",
    ],
    [
      section(
        "totals",
        "All AI calls of the period",
        "period_figures",
        ["runs", "failed_runs", "failed_percent", "fallback_runs", "fallback_percent_of_routed"],
        [[runs, failedRuns, pct(failedRuns, runs), fallbackRuns, pct(fallbackRuns, withRoute)]],
      ),
      section(
        "by_provider_model_route",
        "Calls by provider, model and route",
        "period_figures",
        [
          "provider",
          "model",
          "route",
          "runs",
          "failed_runs",
          "failed_percent",
          "attempts",
          "avg_duration_ms",
          "worst_daily_p95_ms",
        ],
        providerRows,
        120,
      ),
      section(
        "by_status",
        "Calls by outcome",
        "period_figures",
        ["status", "runs"],
        byStatus.map(cells),
      ),
      section(
        "by_day",
        "Calls and failures by UTC day",
        "period_figures",
        ["day", "runs", "failed_runs", "failed_percent"],
        byDay,
        400,
      ),
    ],
  );
}

// ---------------------------------------------------------------- 4. platform health
export async function buildPlatformHealthReport(
  src: PlatformOpsSource,
  period: Period,
  now: Date,
): Promise<ReportTables> {
  const [queue, hooks, agent, usage, budgets, switches] = await Promise.all([
    src.jobQueueState(),
    src.webhookEventState(),
    src.agentRunsDaily(period),
    src.aiUsageDaily(period),
    src.budgetsState(),
    src.killSwitchesState(),
  ]);
  const queueRows = queue.map((r): Cell[] => [
    r.event_type,
    r.status,
    num(r.events),
    num(r.retried),
    num(r.max_attempts),
    num(r.oldest_age_seconds),
  ]);
  const hookRows = hooks.map((r): Cell[] => [
    r.provider_key,
    r.status,
    num(r.events),
    num(r.retried),
    num(r.oldest_age_seconds),
  ]);
  const dead = queue.filter((r) => r.status === "dead").reduce((a, r) => a + num(r.events), 0);
  const deadHooks = hooks.filter((r) => r.status === "dead").reduce((a, r) => a + num(r.events), 0);
  const outcomes = group(
    agent,
    (r) => [r.status, txt(r.end_reason)],
    (r) => [num(r.runs)],
  );
  const runs = usage.reduce((a, r) => a + num(r.runs), 0);
  const failedRuns = usage.reduce((a, r) => a + (FAILED.has(r.status) ? num(r.runs) : 0), 0);
  const blocked = switches.filter((s) => s.state === "blocked");
  const switchCounts = group(
    switches,
    (s) => [s.scope_type, txt(s.target), txt(s.agent_kind), s.state],
    () => [1],
  );
  const budgetCounts = group(
    budgets,
    (b) => [b.scope_type, b.agent_kind, b.period],
    () => [1],
  );
  const platformBudgets = budgets
    .filter((b) => b.scope_type === "platform")
    .map((b): Cell[] => [
      b.agent_kind,
      b.period,
      num(b.limit_micros),
      num(b.max_run_micros),
      num(b.max_steps),
    ]);
  return finish(
    "platform_health",
    period,
    now,
    [
      "Sections marked `snapshot_now` show how things stand when the report is made, not figures of the period. Ages are in seconds.",
      "A switch is shown by its state only; the reason and the person who set it are not in these figures.",
    ],
    [
      section(
        "ai_calls",
        "AI calls of the period",
        "period_figures",
        ["runs", "failed_runs", "failed_percent"],
        [[runs, failedRuns, pct(failedRuns, runs)]],
      ),
      section(
        "agent_run_outcomes",
        "Agent runs of the period by outcome and end reason",
        "period_figures",
        ["status", "end_reason", "runs"],
        outcomes.map(cells),
        80,
      ),
      section(
        "job_queue_now",
        "Job queue by event type and state",
        "snapshot_now",
        ["event_type", "status", "events", "retried", "max_attempts", "oldest_age_seconds"],
        queueRows,
        120,
      ),
      section(
        "webhooks_now",
        "Incoming webhook events by provider and state",
        "snapshot_now",
        ["provider", "status", "events", "retried", "oldest_age_seconds"],
        hookRows,
        80,
      ),
      section(
        "dead_now",
        "Dead letters now",
        "snapshot_now",
        ["dead_jobs", "dead_webhook_events"],
        [[dead, deadHooks]],
      ),
      section(
        "kill_switch_counts_now",
        "Kill switches by level and state",
        "snapshot_now",
        ["scope_type", "target", "agent_kind", "state", "switches"],
        switchCounts.map(cells),
        80,
      ),
      section(
        "kill_switches_blocked_now",
        "Kill switches that block now",
        "snapshot_now",
        ["scope_type", "shop_id", "target", "agent_kind", "tool_key", "set_at"],
        blocked.map((s): Cell[] => [
          s.scope_type,
          s.shop_id,
          s.target,
          s.agent_kind,
          s.tool_key,
          s.set_at,
        ]),
        50,
      ),
      section(
        "budget_counts_now",
        "AI budgets set, by level, agent kind and period",
        "snapshot_now",
        ["scope_type", "agent_kind", "period", "budgets"],
        budgetCounts.map(cells),
        40,
      ),
      section(
        "platform_budgets_now",
        "Platform AI budgets (limits in millionths of the currency)",
        "snapshot_now",
        ["agent_kind", "period", "limit_micros", "max_run_micros", "max_steps"],
        platformBudgets,
        10,
      ),
    ],
  );
}

// ---------------------------------------------------------------- one entry point
const BUILDERS = {
  ai_cost: buildAiCostReport,
  ai_usage: buildAiUsageReport,
  ai_provider: buildAiProviderReport,
  platform_health: buildPlatformHealthReport,
} as const;

/** Builds the figures of one report kind. `now` is passed in so the same data and the same time always give the same report. */
export function buildReport(
  kind: ReportKind,
  src: PlatformOpsSource,
  period: Period,
  now: Date,
): Promise<ReportTables> {
  const build = BUILDERS[kind];
  if (!build) throw new Error("unknown report kind");
  return build(src, period, now);
}
