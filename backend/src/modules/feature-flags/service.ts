import {
  flagRowSchema,
  resolveFlag,
  type FlagAnswer,
  type FlagContext,
  type FlagRow,
} from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";

/**
 * Phase 146: reading the feature flags (table of migration 59). The backend reads ALL rows through the database function and keeps them
 * in memory for a short time, so a question about a flag costs no query most of the time. Nothing calls this yet (phase 147 puts it in
 * the country check and the assistant), and nothing writes flags (phase 148).
 * Fail-safe: when the reading fails and an earlier reading exists, the earlier rows are used for a short extra time; when none exists the error goes up,
 * so a caller decides (it must not guess "on"). A row the schema does not accept is skipped, never trusted.
 */
export interface FlagsRepo {
  readAll(q: Queryable): Promise<FlagRow[]>;
}

export const pgFlagsRepo: FlagsRepo = {
  async readAll(q) {
    const { rows } = await q.query(
      "select flag_key, scope, scope_value, enabled from private.feature_flags_read()",
    );
    const out: FlagRow[] = [];
    for (const r of rows) {
      const parsed = flagRowSchema.safeParse(r);
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  },
};

export interface FeatureFlagsService {
  /** The answer for one flag. Throws only when there are no rows to use at all (never read, and the read fails). */
  check(key: string, ctx?: FlagContext): Promise<FlagAnswer>;
  isEnabled(key: string, ctx?: FlagContext): Promise<boolean>;
  /** Forget the kept rows (an admin change in phase 148 calls this so this process sees it at once). */
  refresh(): void;
}

export interface FlagsServiceOptions {
  tx: TxRunner;
  repo?: FlagsRepo;
  /** How long a reading is used, in milliseconds. */
  ttlMs?: number;
  /** How long an older reading may still be used when a new reading fails. */
  staleMs?: number;
  now?: () => number;
}

export function createFeatureFlagsService(opts: FlagsServiceOptions): FeatureFlagsService {
  const repo = opts.repo ?? pgFlagsRepo;
  const ttl = opts.ttlMs ?? 30_000;
  const stale = opts.staleMs ?? 300_000;
  const now = opts.now ?? Date.now;
  let kept: { rows: FlagRow[]; at: number } | null = null;
  let inflight: Promise<FlagRow[]> | null = null;

  async function rows(): Promise<FlagRow[]> {
    if (kept && now() - kept.at < ttl) return kept.rows;
    if (!inflight) {
      inflight = opts.tx
        .inJobTx(null, (q) => repo.readAll(q))
        .then((r) => {
          kept = { rows: r, at: now() };
          return r;
        })
        .catch((err: unknown) => {
          if (kept && now() - kept.at < stale) return kept.rows;
          throw err;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }

  return {
    async check(key, ctx = {}) {
      return resolveFlag(key, await rows(), ctx);
    },
    async isEnabled(key, ctx = {}) {
      return (await this.check(key, ctx)).enabled;
    },
    refresh() {
      kept = null;
    },
  };
}
