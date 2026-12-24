import { z } from "zod";
import type { TxRunner } from "../../../db/pool.js";
import type { Period, ReportKind, ReportTables } from "../platform-reports/index.js";

/**
 * Phase 94: how a report is written (migration 39): two worker-only functions, nothing else. No shop, so the job transaction has no shop.
 * `store_platform_report` makes the row once per kind and period; a second run finds the first (`created` false). `finish_platform_report` sets the
 * narrative once. The delivery mark (`mark_platform_report_delivered`) belongs to the delivery job (phase 95).
 */
export interface ReportStore {
  storeReport(
    kind: ReportKind,
    period: Period,
    tables: ReportTables,
    agentId: string,
  ): Promise<{ reportId: string; created: boolean }>;
  /** Stores a narrative the consistency check accepted. Throws when the report is gone or already has a narrative. */
  finishReport(reportId: string, narrative: string): Promise<void>;
}

const storedRow = z.object({ report_id: z.string().uuid(), created: z.boolean() });

export function createReportStore(tx: TxRunner): ReportStore {
  return {
    async storeReport(kind, period, tables, agentId) {
      const { rows } = await tx.inJobTx(null, (q) =>
        q.query(
          "select report_id, created from private.store_platform_report($1, $2::date, $3::date, $4::jsonb, $5::uuid)",
          [kind, period.start, period.end, JSON.stringify(tables), agentId],
        ),
      );
      const p = storedRow.parse(rows[0]);
      return { reportId: p.report_id, created: p.created };
    },
    async finishReport(reportId, narrative) {
      // `true` is written only here, and only for a text the check accepted: the column says "checked", so nothing else may reach this call.
      await tx.inJobTx(null, (q) =>
        q.query("select private.finish_platform_report($1::uuid, $2, true)", [reportId, narrative]),
      );
    },
  };
}
