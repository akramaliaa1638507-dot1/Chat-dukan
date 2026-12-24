import { z } from "zod";
import type { TxRunner } from "../../db/pool.js";
import { REPORT_KINDS } from "../ai/platform-reports/index.js";
import type { ReportKind } from "../ai/platform-reports/index.js";
import { COST_CATEGORIES } from "./schemas.js";
import type { CostInput, CostsQuery, ReportsQuery } from "./schemas.js";

/**
 * Phase 96: the database side of the admin API. Every call is ONE transaction of the signed-in person (`inUserTx`: actor `user`, `app.user_id` set),
 * and every call is one of the definer functions of migration 44, which check the admin role themselves. There is no shop and no table access here.
 */
export interface ReportSummary {
  id: string;
  kind: ReportKind;
  periodStart: string;
  periodEnd: string;
  hasNarrative: boolean;
  narrativeChecked: boolean;
  deliveredAt: string | null;
  createdAt: string;
}
export interface ReportDetail extends ReportSummary {
  tables: unknown;
  narrative: string | null;
}
export interface CostEntry {
  id: string;
  month: string;
  category: (typeof COST_CATEGORIES)[number];
  vendor: string;
  amountMinor: number;
  currency: string;
  note: string | null;
  enteredBy: string;
  enteredAt: string;
  supersededBy: string | null;
}

export interface PlatformAdminRepo {
  role(userId: string): Promise<string | null>;
  listReports(userId: string, q: ReportsQuery): Promise<ReportSummary[]>;
  getReport(userId: string, id: string): Promise<ReportDetail>;
  listCosts(userId: string, q: CostsQuery): Promise<CostEntry[]>;
  enterCost(userId: string, input: CostInput): Promise<string>;
  correctCost(userId: string, oldId: string, input: CostInput): Promise<string>;
}

const TS = (c: string): string => `to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const D = (c: string): string => `to_char(${c}, 'YYYY-MM-DD')`;
const summary = z.object({
  report_id: z.string().uuid(),
  kind: z.enum(REPORT_KINDS),
  period_start: z.string(),
  period_end: z.string(),
  has_narrative: z.boolean(),
  narrative_checked: z.boolean(),
  delivered_at: z.string().nullable(),
  created_at: z.string(),
});
const detail = z.object({
  report_id: z.string().uuid(),
  kind: z.enum(REPORT_KINDS),
  period_start: z.string(),
  period_end: z.string(),
  tables: z.unknown(),
  narrative: z.string().nullable(),
  narrative_checked: z.boolean(),
  delivered_at: z.string().nullable(),
  created_at: z.string(),
});
const cost = z.object({
  entry_id: z.string().uuid(),
  period_month: z.string(),
  category: z.enum(COST_CATEGORIES),
  vendor: z.string(),
  amount_minor: z.string(),
  currency: z.string(),
  note: z.string().nullable(),
  entered_by: z.string().uuid(),
  entered_at: z.string(),
  superseded_by: z.string().uuid().nullable(),
});
const idRow = z.object({ id: z.string().uuid() });

function safeAmount(s: string): number {
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("platform admin: amount out of range");
  return n;
}

export function createPlatformAdminRepo(tx: TxRunner): PlatformAdminRepo {
  const args = (i: CostInput): unknown[] => [
    i.month,
    i.category,
    i.vendor,
    i.amountMinor,
    i.currency,
    i.note,
  ];
  return {
    async role(userId) {
      const { rows } = await tx.inUserTx(userId, (q) =>
        q.query<{ role: string | null }>("select private.platform_admin_role() as role"),
      );
      const r = rows[0]?.role ?? null;
      return typeof r === "string" ? r : null;
    },
    async listReports(userId, q) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          `select report_id, kind, ${D("period_start")} as period_start, ${D("period_end")} as period_end, has_narrative, narrative_checked, ${TS("delivered_at")} as delivered_at, ${TS("created_at")} as created_at from private.admin_list_platform_reports($1, $2, $3::timestamptz)`,
          [q.kind, q.limit, q.before],
        ),
      );
      return rows.map((r) => {
        const p = summary.parse(r);
        return {
          id: p.report_id,
          kind: p.kind,
          periodStart: p.period_start,
          periodEnd: p.period_end,
          hasNarrative: p.has_narrative,
          narrativeChecked: p.narrative_checked,
          deliveredAt: p.delivered_at,
          createdAt: p.created_at,
        };
      });
    },
    async getReport(userId, id) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          `select report_id, kind, ${D("period_start")} as period_start, ${D("period_end")} as period_end, tables, narrative, narrative_checked, ${TS("delivered_at")} as delivered_at, ${TS("created_at")} as created_at from private.admin_get_platform_report($1::uuid)`,
          [id],
        ),
      );
      const p = detail.parse(rows[0]);
      return {
        id: p.report_id,
        kind: p.kind,
        periodStart: p.period_start,
        periodEnd: p.period_end,
        hasNarrative: p.narrative !== null,
        narrativeChecked: p.narrative_checked,
        deliveredAt: p.delivered_at,
        createdAt: p.created_at,
        tables: p.tables,
        narrative: p.narrative,
      };
    },
    async listCosts(userId, q) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          `select entry_id, ${D("period_month")} as period_month, category, vendor, amount_minor::text as amount_minor, currency, note, entered_by, ${TS("entered_at")} as entered_at, superseded_by from private.admin_list_platform_costs($1::date, $2)`,
          [q.month, q.includeOld],
        ),
      );
      return rows.map((r) => {
        const p = cost.parse(r);
        return {
          id: p.entry_id,
          month: p.period_month,
          category: p.category,
          vendor: p.vendor,
          amountMinor: safeAmount(p.amount_minor),
          currency: p.currency,
          note: p.note,
          enteredBy: p.entered_by,
          enteredAt: p.entered_at,
          supersededBy: p.superseded_by,
        };
      });
    },
    async enterCost(userId, input) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          "select private.admin_enter_platform_cost($1::date, $2, $3, $4::bigint, $5, $6) as id",
          args(input),
        ),
      );
      return idRow.parse(rows[0]).id;
    },
    async correctCost(userId, oldId, input) {
      const { rows } = await tx.inUserTx(userId, (c) =>
        c.query(
          "select private.admin_correct_platform_cost($1::uuid, $2::date, $3, $4, $5::bigint, $6, $7) as id",
          [oldId, ...args(input)],
        ),
      );
      return idRow.parse(rows[0]).id;
    },
  };
}
