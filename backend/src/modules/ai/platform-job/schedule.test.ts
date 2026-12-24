import { describe, expect, it } from "vitest";
import { plannedReports } from "./schedule.js";

// Phase 95: which reports the nightly job plans. 2026-12-07 is a Monday (UTC).
describe("plannedReports", () => {
  it("every day: the four kinds for yesterday, one whole UTC day", () => {
    const p = plannedReports(new Date("2026-12-08T05:30:00Z"));
    expect(p.map((x) => x.kind)).toEqual(["ai_cost", "ai_usage", "platform_health", "ai_provider"]);
    expect(
      p.every(
        (x) =>
          x.cadence === "daily" && x.period.start === "2026-12-07" && x.period.end === "2026-12-07",
      ),
    ).toBe(true);
  });
  it("on a Monday (UTC) the four kinds for the seven days ending yesterday are added", () => {
    const p = plannedReports(new Date("2026-12-07T05:30:00Z"));
    expect(p).toHaveLength(8);
    expect(
      p.filter((x) => x.cadence === "daily").every((x) => x.period.start === "2026-12-06"),
    ).toBe(true);
    expect(
      p
        .filter((x) => x.cadence === "weekly")
        .every((x) => x.period.start === "2026-11-30" && x.period.end === "2026-12-06"),
    ).toBe(true);
  });
  it("the day is the UTC day, not the local one", () => {
    expect(plannedReports(new Date("2026-12-06T23:59:59Z"))).toHaveLength(4);
    expect(plannedReports(new Date("2026-12-07T00:00:00Z"))).toHaveLength(8);
  });
});
