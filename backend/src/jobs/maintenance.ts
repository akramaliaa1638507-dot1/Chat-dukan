import type { Logger } from "pino";
import { runGoogleSheetsSync } from "../modules/google-sheets/sync.js";
import { runWooCommerceSync } from "../modules/woocommerce/reconcile.js";
import { runShopifyReconcile } from "../modules/shopify/reconcile.js";
import type { Queryable, TxRunner } from "../db/pool.js";
import type { StockOps } from "../modules/inventory/stock.js";
import { runPlatformReports } from "../modules/ai/platform-job/index.js";
import type { PlatformJobDeps } from "../modules/ai/platform-job/index.js";
import { runAccountErase } from "../modules/account-deletion/erase.js";
import type { AccountEraseRepo } from "../modules/account-deletion/erase.js";
import type { AuthAdmin } from "../modules/account-deletion/auth-admin.js";
import { runMediaDeleteSweep } from "../modules/media/delete-sweep.js";
import type { MediaDeleteDeps } from "../modules/media/delete-sweep.js";
import { SWEEP_BATCH, SWEEP_ROUNDS_PER_SHOP, SWEEP_SHOPS_PER_RUN, sweepShopBatch } from "../modules/ai/proposals/sweep.js";
import type { SweepPort } from "../modules/ai/proposals/sweep.js";
import { runRetentionSweep } from "../modules/privacy/retention.js";
import type { RetentionTargets } from "../modules/privacy/retention.js";
import type { PrivacyRepo } from "../modules/privacy/repo.js";
import { type KeyRing, rewrapStaleCredentials } from "../secrets/index.js";
import type { WebhookInbox } from "../webhooks/inbox.js";
import { runPlatformEval, type PlatformEvalDeps } from "../modules/ai/prompts/platform-eval.js";
import { runHealthAlert, type HealthAlertDeps } from "../modules/platform-admin/health-alert.js";
import { runCourierReliability } from "../modules/courier-booking/reliability.js";
import { pgExceptionRepo, runExceptionDetection } from "../modules/logistics-exceptions/detect.js";
import { QUEUE } from "./catalog.js";
import type { DeadLetterService } from "./dead-letters.js";
import { safeErrorMessage } from "./errors.js";
import type { Outbox } from "./outbox.js";

/** What a scheduled task returns: counts only. They go into one log line. */
export type MaintenanceSummary = Record<string, number>;
export interface MaintenanceContext {
  signal: AbortSignal;
  logger: Logger;
}
export type MaintenanceRun = (ctx: MaintenanceContext) => Promise<MaintenanceSummary>;

/** The three narrow reads and one delete the tasks need (migration 16 and phase 9). Each runs in a transaction with no shop. */
export interface MaintenanceRepo {
  shopsWithDueReservations(q: Queryable, limit: number): Promise<string[]>;
  listShopIds(q: Queryable, after: string | null, limit: number): Promise<string[]>;
  purgeRequestKeys(q: Queryable, olderThanDays: number): Promise<number>;
}

export const pgMaintenanceRepo: MaintenanceRepo = {
  async shopsWithDueReservations(q, limit) {
    const { rows } = await q.query<{ shop_id: string }>("select shop_id from private.shops_with_due_reservations($1)", [limit]);
    return rows.map((r) => r.shop_id);
  },
  async listShopIds(q, after, limit) {
    const { rows } = await q.query<{ shop_id: string }>("select shop_id from private.list_shop_ids($1, $2)", [after, limit]);
    return rows.map((r) => r.shop_id);
  },
  async purgeRequestKeys(q, days) {
    const { rows } = await q.query<{ n: number }>("select private.purge_request_keys($1) as n", [days]);
    return Number(rows[0]?.n ?? 0);
  },
};

export const REQUEST_KEY_DAYS = 7;
const EXPIRE_SHOPS_PER_RUN = 200;
const EXPIRE_BATCH = 100;
const EXPIRE_ROUNDS_PER_SHOP = 10;
const DRIFT_PAGE = 200;
const DRIFT_ROWS = 100;
const REWRAP_BATCH = 100;
const REWRAP_ROUNDS = 20;
const RETENTION_PAGE = 100;
const RETENTION_PAGES = 50;

export interface MaintenanceDeps {
  tx: TxRunner;
  repo: MaintenanceRepo;
  stock: StockOps;
  inbox: WebhookInbox;
  outbox: Outbox;
  deadLetters: DeadLetterService;
  /** Null when no master keys are configured (allowed outside production). */
  keyRing: KeyRing | null;
  /** The privacy repo and the registered retention targets. Left out in tests that do not need expiry: the task then does nothing. */
  retention?: { repo: PrivacyRepo; targets: RetentionTargets };
  /** The repo and the bucket for deleting customers' files (phase 22F-2). Left out when no storage key is set: the task then does nothing. */
  media?: Omit<MediaDeleteDeps, "tx">;
  /** The two database sides of the proposal sweep (phase 33C-3b-2). Left out in tests that do not need it: the task then does nothing. */
  proposals?: { shopsWithStale(q: Queryable, limit: number): Promise<string[]>; portFor(q: Queryable): SweepPort };
  /** The nightly platform reports (phase 95): the repo, the source, the store, the narrator, the email sender and the owner address. Left out in tests: the task then does nothing. */
  platformReports?: Omit<PlatformJobDeps, "now">;
  /** The erase of accounts whose wait is over (phase 161). Left out in tests that do not need it: the task then does nothing. */
  accountErase?: { repo: AccountEraseRepo; authAdmin: AuthAdmin | null };
  /** Health alert email (phase 255). Left out in tests that do not need it: the task then does nothing. */
  healthAlert?: Omit<HealthAlertDeps, "tx">;
  /** Shared prompt evaluation (phase 266). Left out: the task does nothing. */
  platformPromptEval?: Omit<PlatformEvalDeps, "tx">;
  now?: () => Date;
}

/**
 * The scheduled tasks, one per cron queue of the catalog. Each does its work shop by shop where it touches tenant data: the list of shops
 * is a narrow cross-shop read, then every shop's work runs in that shop's own transaction (so a failure in one shop changes nothing in
 * another, and the error of one shop does not stop the others). Every task is safe to run twice and safe to be skipped for a while.
 */
export function createMaintenance(deps: MaintenanceDeps): Readonly<Record<string, MaintenanceRun>> {
  const { tx, repo, stock } = deps;
  const now = deps.now ?? (() => new Date());

  /** Holds that ran out their timer are given back to the stock (docs/01 section 27). Every minute. */
  const stockExpire: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    const shops = await tx.inJobTx(null, (q) => repo.shopsWithDueReservations(q, EXPIRE_SHOPS_PER_RUN));
    let expired = 0;
    let failedShops = 0;
    for (const shopId of shops) {
      if (signal.aborted) break;
      try {
        for (let round = 0; round < EXPIRE_ROUNDS_PER_SHOP; round += 1) {
          const rows = await tx.inJobTx(shopId, (q) => stock.expireDue(q, shopId, { now: now(), limit: EXPIRE_BATCH }));
          expired += rows.length;
          if (rows.length < EXPIRE_BATCH) break;
        }
      } catch (err) {
        failedShops += 1;
        logger.error({ shopId, err: safeErrorMessage(err) }, "stock expiry failed for one shop; the others go on");
      }
    }
    return { shops: shops.length, expired, failedShops };
  };

  /** The nightly check that stock numbers still add up (docs/03 section 28 item 5). Reports; it never changes stock. */
  const stockDrift: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    let after: string | null = null;
    let shops = 0;
    let drifting = 0;
    let failedShops = 0;
    for (;;) {
      const cursor: string | null = after;
      const page: string[] = await tx.inJobTx(null, (q) => repo.listShopIds(q, cursor, DRIFT_PAGE));
      if (page.length === 0) break;
      for (const shopId of page) {
        if (signal.aborted) return { shops, drifting, failedShops, aborted: 1 };
        try {
          const drift = await tx.inJobTx(shopId, (q) => stock.findDrift(q, shopId, DRIFT_ROWS));
          shops += 1;
          if (drift.length > 0) {
            drifting += 1;
            logger.warn({ shopId, rows: drift.length }, "stock drift found: counted stock differs from the movements");
          }
        } catch (err) {
          failedShops += 1;
          logger.error({ shopId, err: safeErrorMessage(err) }, "stock drift check failed for one shop; the others go on");
        }
      }
      after = page[page.length - 1] ?? null;
      if (page.length < DRIFT_PAGE) break;
    }
    return { shops, drifting, failedShops };
  };

  const purgePayloads: MaintenanceRun = async () => ({ blanked: await deps.inbox.purgePayloads() });
  const purgeOutbox: MaintenanceRun = async () => ({ deleted: await deps.outbox.purge() });
  const purgeRequestKeys: MaintenanceRun = async () => ({ deleted: await tx.inJobTx(null, (q) => repo.purgeRequestKeys(q, REQUEST_KEY_DAYS)) });

  /** Re-wraps credentials that still use an old master key version (phase 6, brief item 54). */
  const rewrapCredentials: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    if (!deps.keyRing) {
      logger.info("no key ring configured: nothing to re-wrap");
      return { skipped: 1 };
    }
    let rewrapped = 0;
    let failed = 0;
    for (let round = 0; round < REWRAP_ROUNDS && !signal.aborted; round += 1) {
      const r = await rewrapStaleCredentials(tx, deps.keyRing, REWRAP_BATCH);
      rewrapped += r.rewrapped;
      failed += r.failed.length;
      if (!r.moreMayRemain) break;
    }
    if (failed > 0) logger.error({ failed }, "some credentials could not be re-wrapped");
    return { rewrapped, failed };
  };

  /** Numbers for the alerts of docs/03 section 9: any dead letter is an error line (the alert hook of phase 53), and the oldest waiting age. */
  const queueStats: MaintenanceRun = async ({ logger }) => {
    const stats = await deps.deadLetters.stats();
    const sum = (status: string) => stats.filter((s) => s.status === status).reduce((n, s) => n + s.count, 0);
    const oldestWaiting = Math.max(0, ...stats.filter((s) => s.status === "pending" || s.status === "accepted" || s.status === "failed").map((s) => s.oldestAgeSeconds));
    const dead = sum("dead");
    if (dead > 0) logger.error({ dead }, "dead letters are waiting for a person");
    return { waiting: sum("pending") + sum("accepted") + sum("failed"), running: sum("processing"), dead, oldestWaitingSeconds: oldestWaiting };
  };

  /**
   * Deletes customer data older than each shop's retention choice (chat messages, media marks). Shop by shop: a failing target of one
   * shop is counted and the others go on. At most 5000 shops per run; the rest follow on the next night (every task is safe to repeat).
   */
  const retention: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    if (!deps.retention) return { skipped: 1 };
    let shops = 0;
    let deleted = 0;
    let failed = 0;
    let after: string | null = null;
    for (let page = 0; page < RETENTION_PAGES && !signal.aborted; page += 1) {
      const r = await runRetentionSweep({ tx, repo: deps.retention.repo, targets: deps.retention.targets, now: now(), after, limit: RETENTION_PAGE });
      shops += r.shops;
      deleted += r.deleted;
      failed += r.failed;
      if (r.nextAfter === null) break;
      after = r.nextAfter;
    }
    if (failed > 0) logger.error({ failed }, "some retention targets failed for some shops; see the audit log of each shop");
    return { shops, deleted, failed };
  };

  /** Deletes the files that erasure or expiry marked for deletion (phase 22F-2). Every 10 minutes. */
  const mediaDelete: MaintenanceRun = async (ctx): Promise<MaintenanceSummary> => {
    if (!deps.media) return { skipped: 1 };
    return runMediaDeleteSweep({ tx, ...deps.media }, ctx);
  };

  /**
   * Closes action proposals nobody closed (phase 33C-3b-2): undecided or approved ones past their time become `expired`, one left `executing`
   * for over 15 minutes becomes `failed` (`execution_lost`). Shop by shop, each in its own transaction; one failing shop does not stop the others.
   * Counts only in the summary. Every 5 minutes.
   */
  const proposalSweep: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    const sweep = deps.proposals;
    if (!sweep) return { skipped: 1 };
    const shops = await tx.inJobTx(null, (q) => sweep.shopsWithStale(q, SWEEP_SHOPS_PER_RUN));
    let expired = 0;
    let lost = 0;
    let failedShops = 0;
    for (const shopId of shops) {
      if (signal.aborted) break;
      try {
        for (let round = 0; round < SWEEP_ROUNDS_PER_SHOP; round += 1) {
          const batch = await tx.inJobTx(shopId, (q) => sweepShopBatch(sweep.portFor(q), shopId, SWEEP_BATCH));
          expired += batch.expired;
          lost += batch.lost;
          if (batch.lost > 0) logger.warn({ shopId, lost: batch.lost }, "action proposals were left executing and are now failed (execution_lost)");
          if (!batch.full) break;
        }
      } catch (err) {
        failedShops += 1;
        logger.error({ shopId, err: safeErrorMessage(err) }, "proposal sweep failed for one shop; the others go on");
      }
    }
    return { shops: shops.length, expired, lost, failedShops };
  };

  /** The nightly platform reports (phase 95): make, email, purge, alert. Counts only in the summary. Every day at 05:30 UTC. */
  const platformReports: MaintenanceRun = async (ctx): Promise<MaintenanceSummary> => {
    if (!deps.platformReports) return { skipped: 1 };
    return runPlatformReports({ ...deps.platformReports, ...(deps.now ? { now: deps.now } : {}) }, ctx);
  };

  /** Erases the accounts whose 14 day wait is over, one request at a time (phase 161). Counts only in the summary. Every 15 minutes. */
  const accountErase: MaintenanceRun = async (ctx): Promise<MaintenanceSummary> => {
    if (!deps.accountErase) return { skipped: 1 };
    return runAccountErase({ tx, repo: deps.accountErase.repo, authAdmin: deps.accountErase.authAdmin }, ctx);
  };

  /** Delivered and failed counts per courier and shop (phase 176). Every day at 04:10 UTC. */
  const courierReliability: MaintenanceRun = (ctx) => runCourierReliability({ tx, listShopIds: repo.listShopIds }, ctx);

  /** Opens and resolves delivery problems (phase 178). Every hour at minute 25. */
  const deliveryExceptions: MaintenanceRun = (ctx) => runExceptionDetection({ tx, repo: pgExceptionRepo, listShopIds: repo.listShopIds }, ctx);

  /** Emails staff about health alerts (phase 255). Every 5 minutes. */
  const healthAlert: MaintenanceRun = async (): Promise<MaintenanceSummary> => (deps.healthAlert ? runHealthAlert({ tx, ...deps.healthAlert }) : { skipped: 1 });

  /** Phase 266. One version per run; the schedule comes back every minute. */
  const platformPromptEval: MaintenanceRun = async (): Promise<MaintenanceSummary> => (deps.platformPromptEval ? runPlatformEval({ tx, ...deps.platformPromptEval }) : { skipped: 1 });

  return {
    [QUEUE.platformPromptEval]: platformPromptEval,
    [QUEUE.healthAlert]: healthAlert,
    [QUEUE.deliveryExceptions]: deliveryExceptions,
    [QUEUE.courierReliability]: courierReliability,
    [QUEUE.accountErase]: accountErase,
    [QUEUE.platformReports]: platformReports,
    [QUEUE.proposalSweep]: proposalSweep,
    [QUEUE.stockExpire]: stockExpire,
    [QUEUE.stockDrift]: stockDrift,
    [QUEUE.googleSheetsSync]: ({ signal }) => runGoogleSheetsSync({ tx, outbox: deps.outbox, ...(deps.now ? { now: () => deps.now!().getTime() } : {}) }, signal),
    [QUEUE.woocommerceSync]: ({ signal }) => runWooCommerceSync({ tx, outbox: deps.outbox, ...(deps.now ? { now: () => deps.now!().getTime() } : {}) }, signal),
    [QUEUE.shopifyReconcile]: ({ signal }) => runShopifyReconcile({ tx, outbox: deps.outbox, ...(deps.now ? { now: () => deps.now!().getTime() } : {}) }, signal),
    [QUEUE.purgePayloads]: purgePayloads,
    [QUEUE.purgeOutbox]: purgeOutbox,
    [QUEUE.purgeRequestKeys]: purgeRequestKeys,
    [QUEUE.rewrapCredentials]: rewrapCredentials,
    [QUEUE.queueStats]: queueStats,
    [QUEUE.retention]: retention,
    [QUEUE.mediaDelete]: mediaDelete,
  };
}
