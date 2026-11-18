import type { Logger } from "pino";
import type { Queryable, TxRunner } from "../db/pool.js";
import type { StockOps } from "../modules/inventory/stock.js";
import { runRetentionSweep } from "../modules/privacy/retention.js";
import type { RetentionTargets } from "../modules/privacy/retention.js";
import type { PrivacyRepo } from "../modules/privacy/repo.js";
import { type KeyRing, rewrapStaleCredentials } from "../secrets/index.js";
import type { WebhookInbox } from "../webhooks/inbox.js";
import { QUEUE } from "./catalog.js";
import type { DeadLetterService } from "./dead-letters.js";
import { safeErrorMessage } from "./errors.js";
import type { Outbox } from "./outbox.js";

export type MaintenanceSummary = Record<string, number>;
export interface MaintenanceContext {
  signal: AbortSignal;
  logger: Logger;
}
export type MaintenanceRun = (ctx: MaintenanceContext) => Promise<MaintenanceSummary>;

export interface MaintenanceRepo {
  shopsWithDueReservations(q: Queryable, limit: number): Promise<string[]>;
  listShopIds(q: Queryable, after: string | null, limit: number): Promise<string[]>;
  purgeRequestKeys(q: Queryable, olderThanDays: number): Promise<number>;
}

export const pgMaintenanceRepo: MaintenanceRepo = {
  async shopsWithDueReservations(q, limit) {
    const { rows } = await q.query<{ shop_id: string }>(
      "select shop_id from private.shops_with_due_reservations($1)",
      [limit],
    );
    return rows.map((r) => r.shop_id);
  },
  async listShopIds(q, after, limit) {
    const { rows } = await q.query<{ shop_id: string }>(
      "select shop_id from private.list_shop_ids($1, $2)",
      [after, limit],
    );
    return rows.map((r) => r.shop_id);
  },
  async purgeRequestKeys(q, days) {
    const { rows } = await q.query<{ n: number }>("select private.purge_request_keys($1) as n", [
      days,
    ]);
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
  keyRing: KeyRing | null;
  retention?: { repo: PrivacyRepo; targets: RetentionTargets };
  now?: () => Date;
}

export function createMaintenance(deps: MaintenanceDeps): Readonly<Record<string, MaintenanceRun>> {
  const { tx, repo, stock } = deps;
  const now = deps.now ?? (() => new Date());

  const stockExpire: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    const shops = await tx.inJobTx(null, (q) =>
      repo.shopsWithDueReservations(q, EXPIRE_SHOPS_PER_RUN),
    );
    let expired = 0;
    let failedShops = 0;
    for (const shopId of shops) {
      if (signal.aborted) break;
      try {
        for (let round = 0; round < EXPIRE_ROUNDS_PER_SHOP; round += 1) {
          const rows = await tx.inJobTx(shopId, (q) =>
            stock.expireDue(q, shopId, { now: now(), limit: EXPIRE_BATCH }),
          );
          expired += rows.length;
          if (rows.length < EXPIRE_BATCH) break;
        }
      } catch (err) {
        failedShops += 1;
        logger.error(
          { shopId, err: safeErrorMessage(err) },
          "stock expiry failed for one shop; the others go on",
        );
      }
    }
    return { shops: shops.length, expired, failedShops };
  };

  const stockDrift: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    let after: string | null = null;
    let shops = 0;
    let drifting = 0;
    let failedShops = 0;
    for (;;) {
      const cursor: string | null = after;
      const page: string[] = await tx.inJobTx<string[]>(null, (q) =>
        repo.listShopIds(q, cursor, DRIFT_PAGE),
      );
      if (page.length === 0) break;
      for (const shopId of page) {
        if (signal.aborted) return { shops, drifting, failedShops, aborted: 1 };
        try {
          const drift = await tx.inJobTx(shopId, (q) => stock.findDrift(q, shopId, DRIFT_ROWS));
          shops += 1;
          if (drift.length > 0) {
            drifting += 1;
            logger.warn(
              { shopId, rows: drift.length },
              "stock drift found: counted stock differs from the movements",
            );
          }
        } catch (err) {
          failedShops += 1;
          logger.error(
            { shopId, err: safeErrorMessage(err) },
            "stock drift check failed for one shop; the others go on",
          );
        }
      }
      after = page[page.length - 1] ?? null;
      if (page.length < DRIFT_PAGE) break;
    }
    return { shops, drifting, failedShops };
  };

  const purgePayloads: MaintenanceRun = async () => ({ blanked: await deps.inbox.purgePayloads() });
  const purgeOutbox: MaintenanceRun = async () => ({ deleted: await deps.outbox.purge() });
  const purgeRequestKeys: MaintenanceRun = async () => ({
    deleted: await tx.inJobTx(null, (q) => repo.purgeRequestKeys(q, REQUEST_KEY_DAYS)),
  });

  const rewrapCredentials: MaintenanceRun = async ({
    signal,
    logger,
  }): Promise<MaintenanceSummary> => {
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

  const queueStats: MaintenanceRun = async ({ logger }) => {
    const stats = await deps.deadLetters.stats();
    const sum = (status: string) =>
      stats.filter((s) => s.status === status).reduce((n, s) => n + s.count, 0);
    const oldestWaiting = Math.max(
      0,
      ...stats
        .filter((s) => s.status === "pending" || s.status === "accepted" || s.status === "failed")
        .map((s) => s.oldestAgeSeconds),
    );
    const dead = sum("dead");
    if (dead > 0) logger.error({ dead }, "dead letters are waiting for a person");
    return {
      waiting: sum("pending") + sum("accepted") + sum("failed"),
      running: sum("processing"),
      dead,
      oldestWaitingSeconds: oldestWaiting,
    };
  };

  const retention: MaintenanceRun = async ({ signal, logger }): Promise<MaintenanceSummary> => {
    if (!deps.retention) return { skipped: 1 };
    let shops = 0;
    let deleted = 0;
    let failed = 0;
    let after: string | null = null;
    for (let page = 0; page < RETENTION_PAGES && !signal.aborted; page += 1) {
      const r = await runRetentionSweep({
        tx,
        repo: deps.retention.repo,
        targets: deps.retention.targets,
        now: now(),
        after,
        limit: RETENTION_PAGE,
      });
      shops += r.shops;
      deleted += r.deleted;
      failed += r.failed;
      if (r.nextAfter === null) break;
      after = r.nextAfter;
    }
    if (failed > 0)
      logger.error(
        { failed },
        "some retention targets failed for some shops; see the audit log of each shop",
      );
    return { shops, deleted, failed };
  };

  return {
    [QUEUE.stockExpire]: stockExpire,
    [QUEUE.stockDrift]: stockDrift,
    [QUEUE.purgePayloads]: purgePayloads,
    [QUEUE.purgeOutbox]: purgeOutbox,
    [QUEUE.purgeRequestKeys]: purgeRequestKeys,
    [QUEUE.rewrapCredentials]: rewrapCredentials,
    [QUEUE.queueStats]: queueStats,
    [QUEUE.retention]: retention,
  };
}
