import type { AdminHealth } from "@chatdukan/shared";
import type { TxRunner } from "../../db/pool.js";
import type { EmailSender } from "../notifications/providers.js";
import { healthChecks, type HealthMeasures } from "./health-rules.js";

/** Phase 255. Emails the owner about health alerts, one message for all of them, and not again for the same check within 3 hours. */
export interface HealthAlertDeps {
  tx: Pick<TxRunner, "inJobTx">;
  email: EmailSender | null;
  ownerEmail: string | null;
}

const LINES: Record<AdminHealth["checks"][number]["code"], (value: number, limit: number) => string> = {
  dead_jobs: (v, l) => `Failed jobs waiting for a person: ${v} (limit ${l})`,
  job_wait: (v, l) => `Oldest waiting job: ${v} seconds (limit ${l})`,
  webhook_wait: (v, l) => `Oldest waiting incoming event: ${v} seconds (limit ${l})`,
  ai_failures: (v, l) => `AI runs failed in the last hour: ${v}% (limit ${l}%)`,
};

export function renderHealthAlert(checks: AdminHealth["checks"]): { subject: string; text: string } {
  return {
    subject: `ChatDukan health alert (${checks.length})`,
    text: [...checks.map((c) => LINES[c.code](c.value, c.limit)), "", "Open /admin/health for the current figures."].join("\n"),
  };
}

export async function runHealthAlert(deps: HealthAlertDeps): Promise<Record<string, number>> {
  const measures = await deps.tx.inJobTx(null, async (q) => {
    const { rows } = await q.query<{ v: HealthMeasures }>("select private.worker_health() as v");
    return rows[0]?.v;
  });
  if (!measures) throw new Error("health figures are not available");
  const alerting = healthChecks(measures).filter((c) => c.alert);
  if (alerting.length === 0) return { alerts: 0, sent: 0 };
  if (deps.email === null || deps.ownerEmail === null) return { alerts: alerting.length, sent: 0, noEmail: 1 };
  const due = await deps.tx.inJobTx(null, async (q) => {
    const { rows } = await q.query<{ v: string[] }>("select private.health_alerts_due($1::text[]) as v", [alerting.map((c) => c.code)]);
    return rows[0]?.v ?? [];
  });
  const send = alerting.filter((c) => due.includes(c.code));
  if (send.length === 0) return { alerts: alerting.length, sent: 0 };
  // Outside any transaction. A failed send is not marked, so the next run tries again.
  await deps.email.send(deps.ownerEmail, renderHealthAlert(send));
  await deps.tx.inJobTx(null, (q) => q.query("select private.mark_health_alerts_sent($1::text[])", [send.map((c) => c.code)]));
  return { alerts: alerting.length, sent: send.length };
}
