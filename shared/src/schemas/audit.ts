import { z } from "zod";

/**
 * One audit row as the API returns it (GET /v1/shops/:shopId/audit, permission audit.read).
 * `before` and `after` were redacted when written. IP and user agent are never returned here.
 */
export const auditEntrySchema = z.object({
  /** Decimal string: the database id is a 64-bit number, which JSON numbers cannot carry safely. */
  id: z.string().regex(/^[0-9]{1,19}$/),
  created_at: z.string(),
  actor_type: z.enum(["user", "ai", "system", "admin"]),
  actor_id: z.string().uuid().nullable(),
  agent_run_id: z.string().uuid().nullable(),
  approved_by: z.string().uuid().nullable(),
  action: z.string(),
  entity_type: z.string(),
  entity_id: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  request_id: z.string().nullable(),
});

export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditPageSchema = z.object({
  entries: z.array(auditEntrySchema),
  /** Pass as `before` to get the next older page. Null when there is nothing older. */
  next_before: z
    .string()
    .regex(/^[0-9]{1,19}$/)
    .nullable(),
});

export type AuditPage = z.infer<typeof auditPageSchema>;
