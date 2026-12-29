import { z } from "zod";

/** Phase 251: platform staff see dead jobs and retry one. Never a payload. */
const source = z.enum(["outbox", "webhook"]);
export const adminDeadJobSchema = z.object({
  source, id: z.string().uuid(), shop_id: z.string().uuid(), shop_name: z.string(),
  shop_status: z.enum(["onboarding", "active", "suspended", "closed"]),
  kind: z.string(), attempts: z.number().int(), last_error: z.string().nullable(), created_at: z.string(),
}).strict();
export type AdminDeadJob = z.infer<typeof adminDeadJobSchema>;
export const adminDeadJobListSchema = z.object({ jobs: z.array(adminDeadJobSchema) }).strict();
export type AdminDeadJobList = z.infer<typeof adminDeadJobListSchema>;
export const adminRetryJobRequestSchema = z.object({ source, id: z.string().uuid(), reason: z.string().trim().min(1).max(300) }).strict();
export type AdminRetryJobRequest = z.infer<typeof adminRetryJobRequestSchema>;
