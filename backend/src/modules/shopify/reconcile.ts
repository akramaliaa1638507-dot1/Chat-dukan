import type { TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { importEvent } from "./events.js";

const PAGE = 200;

/** Every night: queue a fresh read of every connected store. It repairs missed webhooks and renews idle tokens. */
export async function runShopifyReconcile(deps: { tx: TxRunner; outbox: Pick<Outbox, "enqueue">; now?: () => number }, signal: AbortSignal): Promise<Record<string, number>> {
  const run = `night-${new Date((deps.now ?? Date.now)()).toISOString().slice(0, 10)}`;
  let after: string | null = null;
  let queued = 0;
  for (;;) {
    const cursor: string | null = after;
    const page: { shop_id: string; account_id: string }[] = await deps.tx.inJobTx(null, async (q) => (await q.query<{ shop_id: string; account_id: string }>("select shop_id, account_id from private.shopify_reconcile_page($1, $2)", [cursor, PAGE])).rows);
    for (const row of page) {
      if (signal.aborted) return { queued, aborted: 1 };
      await deps.tx.inJobTx(row.shop_id, (q) => deps.outbox.enqueue(q, importEvent(row.shop_id, row.account_id, run, "0")));
      queued += 1;
    }
    after = page[page.length - 1]?.account_id ?? null;
    if (page.length < PAGE) return { queued };
  }
}
