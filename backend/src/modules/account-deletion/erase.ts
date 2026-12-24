import type { Logger } from "pino";
import { z } from "zod";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { safeErrorMessage } from "../../jobs/errors.js";
import type { AuthAdmin } from "./auth-admin.js";

/**
 * Phase 161: the erase after the 14 days (docs/13). The scheduled task `maintenance.account_erase` asks the database for the requests that are due
 * and, for each one, erases the account IN PLACE (migration 62: memberships, assistant threads, request keys, the emptied profile) and then marks the
 * request done. Two separate transactions on purpose: the deletion of the sign-in at Supabase (phase 162) happens BETWEEN them, and a failure there leaves the
 * request waiting so the next run repeats it (every step is safe to repeat). With no `authAdmin` (no service key) the account is erased but the request is NOT marked done. One failing request never stops the others. The summary holds counts only.
 */
export interface DueRequest {
  requestId: string;
  userId: string;
}
export interface EraseCounts {
  membershipsRemoved: number;
  membershipsKept: number;
  shopsClosed: number;
  threadsDeleted: number;
  requestKeysDeleted: number;
}

export interface AccountEraseRepo {
  due(q: Queryable, limit: number): Promise<DueRequest[]>;
  erase(q: Queryable, requestId: string): Promise<EraseCounts>;
  complete(q: Queryable, requestId: string): Promise<boolean>;
}

const dueRow = z.object({ request_id: z.string().uuid(), user_id: z.string().uuid() });
const countsRow = z.object({
  memberships_removed: z.number().int(),
  memberships_kept: z.number().int(),
  shops_closed: z.number().int(),
  threads_deleted: z.number().int(),
  request_keys_deleted: z.number().int(),
});

export const pgAccountEraseRepo: AccountEraseRepo = {
  async due(q, limit) {
    const { rows } = await q.query(
      "select request_id, user_id from private.account_deletions_due($1)",
      [limit],
    );
    return rows.map((r) => {
      const p = dueRow.parse(r);
      return { requestId: p.request_id, userId: p.user_id };
    });
  },
  async erase(q, requestId) {
    const { rows } = await q.query<{ out: unknown }>("select private.erase_account($1) as out", [
      requestId,
    ]);
    const p = countsRow.parse(rows[0]?.out);
    return {
      membershipsRemoved: p.memberships_removed,
      membershipsKept: p.memberships_kept,
      shopsClosed: p.shops_closed,
      threadsDeleted: p.threads_deleted,
      requestKeysDeleted: p.request_keys_deleted,
    };
  },
  async complete(q, requestId) {
    const { rows } = await q.query<{ ok: boolean }>(
      "select private.complete_account_deletion($1) as ok",
      [requestId],
    );
    return rows[0]?.ok === true;
  },
};

export const ERASE_PER_RUN = 20;

export async function runAccountErase(
  deps: { tx: TxRunner; repo: AccountEraseRepo; authAdmin: AuthAdmin | null; limit?: number },
  ctx: { signal: AbortSignal; logger: Logger },
): Promise<Record<string, number>> {
  const { tx, repo } = deps;
  const due = await tx.inJobTx(null, (q) => repo.due(q, deps.limit ?? ERASE_PER_RUN));
  let erased = 0;
  let completed = 0;
  let shopsClosed = 0;
  let failed = 0;
  let waitingForAuth = 0;
  for (const d of due) {
    if (ctx.signal.aborted) break;
    try {
      const counts = await tx.inJobTx(null, (q) => repo.erase(q, d.requestId));
      erased += 1;
      shopsClosed += counts.shopsClosed;
      // Phase 162: the sign-in at Supabase is deleted here, before the request is marked done.
      if (deps.authAdmin === null) {
        waitingForAuth += 1;
        continue;
      }
      await deps.authAdmin.deleteUser(d.userId);
      if (await tx.inJobTx(null, (q) => repo.complete(q, d.requestId))) completed += 1;
    } catch (err) {
      failed += 1;
      // The request id only: no person id, no name.
      ctx.logger.error(
        { requestId: d.requestId, err: safeErrorMessage(err) },
        "account erase failed for one request; the others go on",
      );
    }
  }
  if (shopsClosed > 0)
    ctx.logger.warn(
      { shopsClosed },
      "shops were closed because their last other owner left before this erase",
    );
  if (waitingForAuth > 0)
    ctx.logger.warn(
      { waitingForAuth },
      "accounts were erased but their sign-ins were not deleted: the Supabase URL or service key is not set; the requests stay waiting",
    );
  return { due: due.length, erased, completed, failed, shopsClosed, waitingForAuth };
}
