import { z } from "zod";
import type { TxRunner } from "../../../db/pool.js";
import { REPORT_KINDS, createPlatformOpsSource } from "../platform-reports/index.js";
import type {
  Period,
  PlatformOpsSource,
  ReportKind,
  ReportTables,
} from "../platform-reports/index.js";

/**
 * Phase 95: everything the report job reads from or writes to the database, in one place. All of it runs in a job transaction with NO shop, and every
 * call is one of the worker-only functions of migrations 39 and 43, except the figures: those are read with the rights of the role `app_platform_ai`
 * (`set local role`, which only ever narrows what the worker may do), so the report code can reach the eight platform_ops views and nothing else.
 */
export const PLATFORM_ROLE = "app_platform_ai";
/** A report whose email failed is tried again for this many days, then left alone (it stays stored; the admin API lists it, phase 97). */
export const DELIVER_DAYS = 7;
export const DELIVER_LIMIT = 20;

export interface StoredReport {
  reportId: string;
  kind: ReportKind;
  period: Period;
  tables: ReportTables;
  narrative: string | null;
  narrativeChecked: boolean;
  createdAt: string;
}

export interface PlatformJobRepo {
  /** The platform Company AI agent id while it is `active`; null when it is switched off, paused or missing. */
  agentId(): Promise<string | null>;
  /** Reports not yet delivered, created in the last DELIVER_DAYS days, oldest first, at most DELIVER_LIMIT. */
  toDeliver(): Promise<StoredReport[]>;
  /** Marks one report delivered. Throws when it is gone or already marked. */
  markDelivered(reportId: string): Promise<void>;
  /** The 12 month purge of reports and of platform AI runs. Returns what was deleted. */
  purge(): Promise<{ reports: number; runs: number }>;
}

const cell = z.union([z.string(), z.number(), z.null()]);
const tablesSchema = z.object({
  version: z.literal(1),
  kind: z.enum(REPORT_KINDS),
  period: z.object({ start: z.string(), end: z.string() }),
  generated_at: z.string(),
  notes: z.array(z.string()),
  sections: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      basis: z.enum(["period_figures", "estimate", "entered_by_hand", "snapshot_now"]),
      columns: z.array(z.string()),
      rows: z.array(z.array(cell)),
      truncated: z.boolean(),
    }),
  ),
});
const rowSchema = z.object({
  report_id: z.string().uuid(),
  kind: z.enum(REPORT_KINDS),
  period_start: z.string(),
  period_end: z.string(),
  tables: tablesSchema,
  narrative: z.string().nullable(),
  narrative_checked: z.boolean(),
  created_at: z.string(),
});

export function createPlatformJobRepo(tx: TxRunner): PlatformJobRepo {
  return {
    async agentId() {
      const { rows } = await tx.inJobTx(null, (q) =>
        q.query<{ id: string | null }>("select private.platform_report_agent() as id"),
      );
      const id = rows[0]?.id ?? null;
      return typeof id === "string" ? id : null;
    },
    async toDeliver() {
      const { rows } = await tx.inJobTx(null, (q) =>
        q.query(
          "select report_id, kind, to_char(period_start, 'YYYY-MM-DD') as period_start, to_char(period_end, 'YYYY-MM-DD') as period_end, tables, narrative, narrative_checked, created_at::text as created_at from private.platform_reports_to_deliver($1, $2)",
          [DELIVER_DAYS, DELIVER_LIMIT],
        ),
      );
      return rows.map((r) => {
        const p = rowSchema.parse(r);
        return {
          reportId: p.report_id,
          kind: p.kind,
          period: { start: p.period_start, end: p.period_end },
          tables: p.tables,
          narrative: p.narrative,
          narrativeChecked: p.narrative_checked,
          createdAt: p.created_at,
        };
      });
    },
    async markDelivered(reportId) {
      await tx.inJobTx(null, (q) =>
        q.query("select private.mark_platform_report_delivered($1::uuid)", [reportId]),
      );
    },
    async purge() {
      return tx.inJobTx(null, async (q) => {
        const a = await q.query<{ n: number }>("select private.purge_platform_reports() as n");
        const b = await q.query<{ n: number }>("select private.purge_platform_ai_runs() as n");
        return { reports: Number(a.rows[0]?.n ?? 0), runs: Number(b.rows[0]?.n ?? 0) };
      });
    },
  };
}

/**
 * The report source for the worker: every read is its own short transaction that first switches to `app_platform_ai`. Eight reads, eight
 * transactions (not one snapshot): the `snapshot_now` sections say what they are, and the period sections are whole past days.
 */
export function createRoleScopedSource(tx: TxRunner): PlatformOpsSource {
  const inRole = <T>(read: (s: PlatformOpsSource) => Promise<T>): Promise<T> =>
    tx.inJobTx(null, async (q) => {
      await q.query(`set local role ${PLATFORM_ROLE}`);
      return read(createPlatformOpsSource(q));
    });
  return {
    aiUsageDaily: (p) => inRole((s) => s.aiUsageDaily(p)),
    aiCostByShopDaily: (p) => inRole((s) => s.aiCostByShopDaily(p)),
    agentRunsDaily: (p) => inRole((s) => s.agentRunsDaily(p)),
    budgetsState: () => inRole((s) => s.budgetsState()),
    killSwitchesState: () => inRole((s) => s.killSwitchesState()),
    jobQueueState: () => inRole((s) => s.jobQueueState()),
    webhookEventState: () => inRole((s) => s.webhookEventState()),
    costEntriesCurrent: (p) => inRole((s) => s.costEntriesCurrent(p)),
  };
}
