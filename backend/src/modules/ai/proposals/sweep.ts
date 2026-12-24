/**
 * Phase 33C-3b-2: the SWEEP of action proposals (docs/05 section 7.2d). One scheduled task closes what nobody closed:
 *   - `proposed` past its time          -> `expired` (nobody decided in time)
 *   - `approved` past its time          -> `expired` (the approval event never ran, or was never delivered; it is too late to run now)
 *   - `executing` for longer than 15 min -> `failed` with the code `execution_lost` (the worker died between the two transactions of 33C-3b-1)
 *
 * Why `failed` is true for a lost `executing` row: the tool's effect and the move to `executed` are written in ONE transaction (execute.ts, B).
 * If the row is still `executing` and no transaction holds it, that transaction never committed, so the effect did NOT happen. The sweep takes
 * the row with `for update skip locked`, so a transaction that is still running (it holds the row) is never touched. This holds for tools whose
 * whole effect is a database write in that transaction (the rule for every tool of the registry so far). A future tool that calls an outside
 * service must make that call idempotent by the key `proposal:<id>` and the sweep must be revisited for it (docs/05 section 7.2d).
 *
 * The sweep never runs a tool, never calls a model and never approves anything: it only writes the end states the database already allows to
 * the backend. Pure logic over a port; the SQL is in sweep-repo.ts.
 */

/** How long a proposal may stay `executing` before it is called lost. The database function takes the same number as a parameter. */
export const EXECUTING_LOST_MINUTES = 15;
export const SWEEP_SHOPS_PER_RUN = 200;
export const SWEEP_BATCH = 100;
export const SWEEP_ROUNDS_PER_SHOP = 10;

export type StaleStatus = "proposed" | "approved" | "executing";

export interface StaleRow {
  id: string;
  shopId: string;
  agentId: string;
  runId: string;
  toolKey: string;
  status: StaleStatus;
}

export type SweepAudit = {
  action: "ai.proposal.expire" | "ai.proposal.fail";
  row: StaleRow;
  reason: string | null;
};

export interface SweepPort {
  /** Up to `limit` stale rows of this shop, locked for the rest of the transaction; a row another transaction holds is left out. */
  lockStale(shopId: string, limit: number): Promise<StaleRow[]>;
  /** Moves one row from the state it was read in. False when it was not in that state any more (nothing was written). */
  move(
    shopId: string,
    proposalId: string,
    from: StaleStatus,
    to: "expired" | "failed",
    reason: string | null,
  ): Promise<boolean>;
  audit(entry: SweepAudit): Promise<void>;
}

export interface SweepBatch {
  expired: number;
  lost: number;
  /** True when the batch was full, so more rows may be waiting. */
  full: boolean;
}

export function sweepDecision(status: StaleStatus): {
  to: "expired" | "failed";
  reason: string | null;
  action: SweepAudit["action"];
} {
  if (status === "executing")
    return { to: "failed", reason: "execution_lost", action: "ai.proposal.fail" };
  return { to: "expired", reason: null, action: "ai.proposal.expire" };
}

/** One batch for one shop, on the one transaction of that shop. Every move has its audit row in the same transaction. */
export async function sweepShopBatch(
  port: SweepPort,
  shopId: string,
  limit: number = SWEEP_BATCH,
): Promise<SweepBatch> {
  const rows = await port.lockStale(shopId, limit);
  let expired = 0;
  let lost = 0;
  for (const row of rows) {
    if (row.shopId !== shopId)
      throw new Error("a proposal of another shop came back from the sweep");
    const d = sweepDecision(row.status);
    if (!(await port.move(shopId, row.id, row.status, d.to, d.reason))) continue;
    await port.audit({ action: d.action, row, reason: d.reason });
    if (d.to === "failed") lost += 1;
    else expired += 1;
  }
  return { expired, lost, full: rows.length >= limit };
}
