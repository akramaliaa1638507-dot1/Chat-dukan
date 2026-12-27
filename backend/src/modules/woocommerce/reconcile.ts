import type { TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { wooImportEvent } from "./events.js";

const PAGE = 200;

/** Every hour: queue a fresh read of every connected store (there are no webhooks before phase 196). */
export async function runWooCommerceSync(deps: { tx: TxRunner; outbox: Pick<Outbox, "enqueue">; now?: () => number }, signal: AbortSignal): Promise<Record<string, number>> {
  const run = `hour-${new Date((deps.now ?? Date.now)()).toISOString().slice(0, 13)}`;
  let after: string | null = null;
  let queued = 0;
  for (;;) {
    const cursor: string | null = after;
    const page: { shop_id: string; account_id: string }[] = await deps.tx.inJobTx(null, async (q) => (await q.query<{ shop_id: string; account_id: string }>("select shop_id, account_id from private.woocommerce_sync_page($1, $2)", [cursor, PAGE])).rows);
    for (const row of page) {
      if (signal.aborted) return { queued, aborted: 1 };
      await deps.tx.inJobTx(row.shop_id, (q) => deps.outbox.enqueue(q, wooImportEvent(row.shop_id, row.account_id, run, 1)));
      queued += 1;
    }
    after = page[page.length - 1]?.account_id ?? null;
    if (page.length < PAGE) return { queued };
  }
}
