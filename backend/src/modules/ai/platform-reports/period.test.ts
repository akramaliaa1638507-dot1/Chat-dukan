import { describe, expect, it } from "vitest";
import {
  MAX_REPORT_DAYS,
  lastSevenDaysPeriod,
  monthStart,
  parsePeriod,
  utcToday,
  yesterdayPeriod,
} from "./period.js";
import type { ReportPeriodError } from "./period.js";

const now = new Date("2026-12-05T10:30:00Z");
const code = (f: () => unknown): string | undefined => {
  try {
    f();
  } catch (e) {
    return (e as ReportPeriodError).code;
  }
  return undefined;
};

describe("report period", () => {
  it("accepts real UTC days, today included", () => {
    expect(parsePeriod("2026-12-01", "2026-12-05", now)).toEqual({
      start: "2026-12-01",
      end: "2026-12-05",
    });
    expect(parsePeriod("2026-12-05", "2026-12-05", now)).toEqual({
      start: "2026-12-05",
      end: "2026-12-05",
    });
  });
  it("refuses text that is not a real date", () => {
    expect(code(() => parsePeriod("2026-02-31", "2026-03-01", now))).toBe("bad_date");
    expect(code(() => parsePeriod("2026-12-1", "2026-12-05", now))).toBe("bad_date");
    expect(code(() => parsePeriod("2026-12-01", "x", now))).toBe("bad_date");
  });
  it("refuses an end before the start, a future end and a period over 92 days", () => {
    expect(code(() => parsePeriod("2026-12-05", "2026-12-01", now))).toBe("end_before_start");
    expect(code(() => parsePeriod("2026-12-01", "2026-12-06", now))).toBe("future");
    expect(MAX_REPORT_DAYS).toBe(92);
    expect(code(() => parsePeriod("2026-09-03", "2026-12-04", now))).toBe("too_long"); // 93 days
    expect(parsePeriod("2026-09-04", "2026-12-04", now).start).toBe("2026-09-04"); // 92 days is the longest
  });
  it("gives the daily and weekly periods in UTC", () => {
    expect(utcToday(now)).toBe("2026-12-05");
    expect(yesterdayPeriod(now)).toEqual({ start: "2026-12-04", end: "2026-12-04" });
    expect(lastSevenDaysPeriod(now)).toEqual({ start: "2026-11-28", end: "2026-12-04" });
    expect(yesterdayPeriod(new Date("2026-03-01T00:00:00Z"))).toEqual({
      start: "2026-02-28",
      end: "2026-02-28",
    });
  });
  it("finds the first day of a month", () => {
    expect(monthStart("2026-12-05")).toBe("2026-12-01");
  });
});
