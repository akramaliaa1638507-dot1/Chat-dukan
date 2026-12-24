import type { Logger } from "pino";
import type { TxRunner } from "../../db/pool.js";
import { safeErrorMessage } from "../../jobs/errors.js";
import type { MediaRepo } from "./repo.js";
import type { MediaStorage } from "./storage.js";

const SHOP_PAGE = 100;
const SHOP_PAGES = 50;
const BATCH = 50;
const ROUNDS_PER_SHOP = 10;

export interface MediaDeleteDeps {
  tx: TxRunner;
  repo: MediaRepo;
  storage: MediaStorage;
}

/**
 * Deletes the files that erasure or expiry marked `pending_delete` (phase 22F-2, closes brief item 154). Shop by shop, each shop in its own
 * transactions, and the outside call never inside one:
 *  1. read (transaction): the next rows marked for deletion;
 *  2. delete each file in the bucket (a file already gone counts as deleted); a file that cannot be deleted stays marked and is tried
 *     again on the next run;
 *  3. write (transaction): the rows of the deleted files become `deleted`; a row that no message points at is removed.
 * A row that a message still points at stays as a record with the state `deleted` (migration 23). Safe to run twice, safe to be skipped.
 */
export async function runMediaDeleteSweep(
  deps: MediaDeleteDeps,
  ctx: { signal: AbortSignal; logger: Logger },
): Promise<Record<string, number>> {
  const { tx, repo, storage } = deps;
  let shops = 0;
  let files = 0;
  let rows = 0;
  let failedFiles = 0;
  let failedShops = 0;
  let after: string | null = null;

  for (let page = 0; page < SHOP_PAGES && !ctx.signal.aborted; page += 1) {
    const cursor: string | null = after;
    const ids: string[] = await tx.inJobTx(null, (q) =>
      repo.shopsWithPending(q, cursor, SHOP_PAGE),
    );
    if (ids.length === 0) break;
    for (const shopId of ids) {
      if (ctx.signal.aborted) break;
      shops += 1;
      try {
        for (let round = 0; round < ROUNDS_PER_SHOP && !ctx.signal.aborted; round += 1) {
          const pending = await tx.inJobTx(shopId, (q) => repo.listPending(q, shopId, BATCH));
          if (pending.length === 0) break;
          const gone: string[] = [];
          for (const row of pending) {
            try {
              await storage.remove(row.storage_path);
              gone.push(row.id);
            } catch (err) {
              failedFiles += 1;
              ctx.logger.warn(
                { shopId, err: safeErrorMessage(err) },
                "a customer file could not be deleted; it stays marked and is tried again",
              );
            }
          }
          files += gone.length;
          if (gone.length > 0) {
            await tx.inJobTx(shopId, async (q) => {
              for (const id of gone) if (await repo.markDeleted(q, shopId, id)) rows += 1;
              await repo.dropOrphans(q, shopId, gone);
            });
          }
          // Nothing could be deleted in this round: the same rows would come back, so leave the shop until the next run.
          if (gone.length === 0 || pending.length < BATCH) break;
        }
      } catch (err) {
        failedShops += 1;
        ctx.logger.error(
          { shopId, err: safeErrorMessage(err) },
          "file deletion failed for one shop; the others go on",
        );
      }
    }
    after = ids[ids.length - 1] ?? null;
    if (ids.length < SHOP_PAGE) break;
  }
  return { shops, files, rows, failedFiles, failedShops };
}
