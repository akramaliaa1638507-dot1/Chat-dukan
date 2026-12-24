import { DEFAULT_RETENTION } from "@chatdukan/shared";
import type { RetentionSettings } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { PrivacyRepo } from "./repo.js";

/**
 * Expiry of personal data by the merchant's retention choices (docs/03 section 8 item 4). This is the frame: it decides
 * WHEN data is old enough and runs each holder's delete step. The holders (messages, media, AI memory) register their
 * target in the phase that creates their table, and the scheduler (a daily job) arrives with the job queue in phase 18.
 * Until then nothing calls it and no target exists.
 */
export interface RetentionTarget {
  id: string;
  /** A merchant setting, or a fixed number of days for data with a platform rule (webhook payloads, AI run text). */
  rule: { setting: keyof RetentionSettings } | { fixedDays: number };
  /**
   * Deletes everything of this shop older than `cutoff` and returns how many rows were removed. Files first, then rows
   * (docs/01 section 5). Runs in a shop transaction with row level security on, never calls an outside service inside it.
   */
  run(q: Queryable, ctx: { shopId: string; cutoff: Date; now: Date }): Promise<number>;
}

/** A safety floor: whatever a setting or a bug says, nothing younger than this is ever expired. */
export const MIN_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;

export class RetentionTargets {
  private readonly targets = new Map<string, RetentionTarget>();
  register(t: RetentionTarget): void {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(t.id))
      throw new Error(`retention target id ${t.id} is invalid`);
    if (this.targets.has(t.id)) throw new Error(`retention target ${t.id} is registered twice`);
    if (
      "fixedDays" in t.rule &&
      (!Number.isInteger(t.rule.fixedDays) || t.rule.fixedDays < MIN_RETENTION_DAYS)
    ) {
      throw new Error(
        `retention target ${t.id}: fixed days must be a whole number of at least ${MIN_RETENTION_DAYS}`,
      );
    }
    this.targets.set(t.id, t);
  }
  list(): RetentionTarget[] {
    return [...this.targets.values()];
  }
}

/** The real list. Empty in phase 9 on purpose. */
export const retentionTargets = new RetentionTargets();

export interface TargetResult {
  id: string;
  deleted?: number;
  error?: string;
}

export interface ShopRetentionResult {
  shopId: string;
  results: TargetResult[];
}

function daysFor(t: RetentionTarget, s: RetentionSettings): number {
  return "fixedDays" in t.rule ? t.rule.fixedDays : s[t.rule.setting];
}

/** One shop. A failing target does not stop the others; its error code is reported, never its message. */
export async function runRetentionForShop(deps: {
  tx: TxRunner;
  repo: PrivacyRepo;
  targets: RetentionTargets;
  shopId: string;
  now: Date;
}): Promise<ShopRetentionResult> {
  const { tx, repo, shopId, now } = deps;
  const targets = deps.targets.list();
  const results: TargetResult[] = [];
  if (targets.length === 0) return { shopId, results };

  const settings =
    (await tx.inJobTx(shopId, (q) => repo.getSettings(q, shopId))) ?? DEFAULT_RETENTION;
  for (const t of targets) {
    try {
      const days = daysFor(t, settings);
      if (!Number.isFinite(days) || days < MIN_RETENTION_DAYS)
        throw Object.assign(new Error("retention too short"), { code: "retention_too_short" });
      const cutoff = new Date(now.getTime() - days * DAY_MS);
      const deleted = await tx.inJobTx(shopId, (q) => t.run(q, { shopId, cutoff, now }));
      results.push({ id: t.id, deleted });
    } catch (err) {
      results.push({
        id: t.id,
        error:
          err instanceof Error && "code" in err && typeof err.code === "string"
            ? err.code
            : "error",
      });
    }
  }

  if (results.some((r) => (r.deleted ?? 0) > 0 || r.error !== undefined)) {
    await tx.inJobTx(shopId, (q) =>
      writeAudit(q, {
        shopId,
        actor: { type: "system" },
        action: "privacy.retention.run",
        entityType: "shop",
        entityId: shopId,
        after: { results },
      }),
    );
  }
  return { shopId, results };
}

export interface SweepResult {
  shops: number;
  deleted: number;
  failed: number;
  /** Pass as `after` to continue. Null when the list of shops is finished. */
  nextAfter: string | null;
}

/** One page of shops (ids from the worker-only function private.list_shop_ids). Run again with nextAfter until it is null. */
export async function runRetentionSweep(deps: {
  tx: TxRunner;
  repo: PrivacyRepo;
  targets: RetentionTargets;
  now: Date;
  after: string | null;
  limit: number;
}): Promise<SweepResult> {
  const ids = await deps.tx.inJobTx(null, async (q) => {
    const { rows } = await q.query<{ shop_id: string }>(
      "/*privacy:shops*/ select shop_id from private.list_shop_ids($1, $2)",
      [deps.after, deps.limit],
    );
    return rows.map((r) => r.shop_id);
  });
  const total: SweepResult = {
    shops: 0,
    deleted: 0,
    failed: 0,
    nextAfter: ids.length >= deps.limit ? (ids[ids.length - 1] ?? null) : null,
  };
  for (const shopId of ids) {
    const r = await runRetentionForShop({
      tx: deps.tx,
      repo: deps.repo,
      targets: deps.targets,
      shopId,
      now: deps.now,
    });
    total.shops += 1;
    for (const x of r.results) {
      total.deleted += x.deleted ?? 0;
      if (x.error !== undefined) total.failed += 1;
    }
  }
  return total;
}
