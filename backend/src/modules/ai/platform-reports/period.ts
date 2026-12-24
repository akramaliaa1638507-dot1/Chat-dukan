import type { Period } from "./types.js";

/** The longest period one report may cover. Reports of a month or a week are the plan; 92 days keeps every query and the stored figures small. */
export const MAX_REPORT_DAYS = 92;
const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ReportPeriodError extends Error {
  constructor(readonly code: "bad_date" | "end_before_start" | "future" | "too_long") {
    super(`report period refused: ${code}`);
  }
}

function toMs(s: string): number {
  if (!DATE.test(s)) throw new ReportPeriodError("bad_date");
  const ms = Date.parse(`${s}T00:00:00Z`);
  // A date like 2026-02-31 rolls over in Date.parse; writing it back must give the same text.
  if (Number.isNaN(ms) || fmt(ms) !== s) throw new ReportPeriodError("bad_date");
  return ms;
}
function fmt(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The UTC day of `now`. */
export function utcToday(now: Date): string {
  return fmt(now.getTime());
}

/** Checks a period: real dates, end not before start, not in the future (UTC), at most MAX_REPORT_DAYS days. */
export function parsePeriod(start: string, end: string, now: Date): Period {
  const s = toMs(start);
  const e = toMs(end);
  if (e < s) throw new ReportPeriodError("end_before_start");
  if (e > toMs(utcToday(now))) throw new ReportPeriodError("future");
  if ((e - s) / DAY + 1 > MAX_REPORT_DAYS) throw new ReportPeriodError("too_long");
  return { start, end };
}

/** The whole UTC day before `now` (what a daily report covers). */
export function yesterdayPeriod(now: Date): Period {
  const d = fmt(toMs(utcToday(now)) - DAY);
  return { start: d, end: d };
}

/** The seven UTC days ending yesterday (what a weekly report covers). */
export function lastSevenDaysPeriod(now: Date): Period {
  const end = toMs(utcToday(now)) - DAY;
  return { start: fmt(end - 6 * DAY), end: fmt(end) };
}

/** The first day of the month of a `YYYY-MM-DD` date; hand-entered costs are kept per month. */
export function monthStart(date: string): string {
  return `${date.slice(0, 8)}01`;
}
