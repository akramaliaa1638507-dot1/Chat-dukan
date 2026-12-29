import type { AdminHealth } from "@chatdukan/shared";

/** Phase 254: the limits (docs/03 section 9, starting values). */
export const HEALTH_LIMITS = { deadJobs: 0, waitSeconds: 300, aiFailurePercent: 10, aiMinRuns: 10 } as const;

export interface HealthMeasures {
  dead_jobs: number;
  job_wait_seconds: number;
  webhook_wait_seconds: number;
  ai_runs: number;
  ai_failed: number;
}

/** A check is an alert only ABOVE its limit. Few AI runs say nothing, so they never raise an alert. */
export function healthChecks(m: HealthMeasures): AdminHealth["checks"] {
  const check = (code: AdminHealth["checks"][number]["code"], value: number, limit: number, enough = true) => ({ code, value, limit, alert: enough && value > limit });
  const percent = m.ai_runs > 0 ? Math.round((m.ai_failed * 100) / m.ai_runs) : 0;
  return [
    check("dead_jobs", m.dead_jobs, HEALTH_LIMITS.deadJobs),
    check("job_wait", m.job_wait_seconds, HEALTH_LIMITS.waitSeconds),
    check("webhook_wait", m.webhook_wait_seconds, HEALTH_LIMITS.waitSeconds),
    check("ai_failures", percent, HEALTH_LIMITS.aiFailurePercent, m.ai_runs >= HEALTH_LIMITS.aiMinRuns),
  ];
}
