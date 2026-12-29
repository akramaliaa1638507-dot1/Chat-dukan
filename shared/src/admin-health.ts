import { z } from "zod";

/** Phase 254: platform health checks. Counts and ages only. */
export const adminHealthCheckCodeSchema = z.enum(["dead_jobs", "job_wait", "webhook_wait", "ai_failures"]);
export const adminHealthSchema = z.object({
  checked_at: z.string(),
  checks: z.array(z.object({ code: adminHealthCheckCodeSchema, value: z.number().int().min(0), limit: z.number().int().min(0), alert: z.boolean() }).strict()),
}).strict();
export type AdminHealth = z.infer<typeof adminHealthSchema>;
