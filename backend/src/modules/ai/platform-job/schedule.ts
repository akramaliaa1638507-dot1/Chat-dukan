import { REPORT_KINDS, lastSevenDaysPeriod, yesterdayPeriod } from "../platform-reports/index.js";
import type { Period, ReportKind } from "../platform-reports/index.js";

/**
 * Phase 95: which reports the nightly job makes. Pure. Every day: the four kinds for yesterday (a whole UTC day). Every Monday (UTC) also the four
 * kinds for the seven days that ended yesterday. A report is stored once per kind and period, so a second run of the job on the same day finds the
 * first and makes nothing new (phase 94).
 */
export interface PlannedReport {
  kind: ReportKind;
  period: Period;
  cadence: "daily" | "weekly";
}

export function plannedReports(now: Date): PlannedReport[] {
  const daily = yesterdayPeriod(now);
  const out: PlannedReport[] = REPORT_KINDS.map((kind) => ({
    kind,
    period: daily,
    cadence: "daily" as const,
  }));
  if (now.getUTCDay() === 1) {
    const week = lastSevenDaysPeriod(now);
    for (const kind of REPORT_KINDS) out.push({ kind, period: week, cadence: "weekly" });
  }
  return out;
}
