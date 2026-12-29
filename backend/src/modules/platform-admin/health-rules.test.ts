import { describe, expect, it } from "vitest";
import { healthChecks, type HealthMeasures } from "./health-rules.js";

const quiet: HealthMeasures = { dead_jobs: 0, job_wait_seconds: 0, webhook_wait_seconds: 0, ai_runs: 0, ai_failed: 0 };
const alerts = (m: Partial<HealthMeasures>) => healthChecks({ ...quiet, ...m }).filter((c) => c.alert).map((c) => c.code);

describe("healthChecks", () => {
  it("raises nothing when quiet or exactly at a limit", () => {
    expect(alerts({})).toEqual([]);
    expect(alerts({ job_wait_seconds: 300, webhook_wait_seconds: 300, ai_runs: 10, ai_failed: 1 })).toEqual([]);
  });
  it("raises each check above its limit", () => {
    expect(alerts({ dead_jobs: 1, job_wait_seconds: 301, webhook_wait_seconds: 301, ai_runs: 10, ai_failed: 2 })).toEqual(["dead_jobs", "job_wait", "webhook_wait", "ai_failures"]);
  });
  it("ignores AI failures when there are too few runs", () => {
    expect(alerts({ ai_runs: 9, ai_failed: 9 })).toEqual([]);
  });
});
