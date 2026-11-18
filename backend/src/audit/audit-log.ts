import type { Queryable } from "../db/pool.js";
import { redactForAudit } from "./redact.js";

/**
 * Who did it. AI actors need the run id (the database refuses an AI row without it); the approving human
 * is named when a person approved the action. System rows (background jobs) have no actor id.
 * Backend roles cannot write 'admin' rows yet (admin phases, 51 and 52).
 */
export type AuditActor =
  | { type: "user"; id: string }
  | { type: "system" }
  | { type: "ai"; id: string; agentRunId: string; approvedBy?: string };

export interface AuditEntry {
  shopId: string;
  actor: AuditActor;
  /** Dotted lowercase name, for example "integration.credential.set". */
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Pass only the fields that changed. Redacted again here, but never rely on that alone. */
  before?: unknown;
  after?: unknown;
  requestId?: string;
  ip?: string;
  userAgent?: string;
}

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/;
const ENTITY = /^[a-z][a-z0-9_]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function cut(value: string | undefined, max: number): string | null {
  return value === undefined || value === "" ? null : value.slice(0, max);
}

/**
 * Writes one audit row on the SAME connection and transaction as the change it describes (docs/05
 * section 12 item 3). Call it inside the transaction callback, after the change. If this throws, the
 * transaction rolls back and the change does not happen: an action that cannot be recorded does not
 * happen (fail closed). Never call it with a separate connection.
 *
 * The database policy additionally requires shop_id to match the transaction's shop, and a user row to
 * name the user of the transaction.
 */
export async function writeAudit(q: Queryable, e: AuditEntry): Promise<void> {
  if (!ACTION.test(e.action) || e.action.length > 80) throw new Error("invalid audit action name");
  if (!ENTITY.test(e.entityType)) throw new Error("invalid audit entity type");
  if (!UUID.test(e.shopId)) throw new Error("invalid audit shop id");
  const a = e.actor;
  if (a.type !== "system" && !UUID.test(a.id)) throw new Error("invalid audit actor id");
  if (a.type === "ai" && !UUID.test(a.agentRunId)) throw new Error("invalid audit agent run id");
  if (a.type === "ai" && a.approvedBy !== undefined && !UUID.test(a.approvedBy))
    throw new Error("invalid audit approver id");

  const before = redactForAudit(e.before);
  const after = redactForAudit(e.after);
  await q.query(
    `insert into public.audit_logs
       (scope_type, shop_id, actor_type, actor_id, agent_run_id, approved_by, action, entity_type, entity_id,
        before, after, request_id, ip, user_agent)
     values ('shop', $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13)`,
    [
      e.shopId,
      a.type,
      a.type === "system" ? null : a.id,
      a.type === "ai" ? a.agentRunId : null,
      a.type === "ai" ? (a.approvedBy ?? null) : null,
      e.action,
      e.entityType,
      cut(e.entityId ?? undefined, 100),
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      cut(e.requestId, 100),
      cut(e.ip, 64),
      cut(e.userAgent, 200),
    ],
  );
}
