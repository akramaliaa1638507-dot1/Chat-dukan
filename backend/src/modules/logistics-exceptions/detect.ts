import type { Queryable, TxRunner } from "../../db/pool.js";
import { safeErrorMessage } from "../../jobs/errors.js";
import { exceptionsOf } from "./rules.js";
import type { DeliveryFacts } from "./rules.js";

/**
 * The hourly job (phase 178): runs the rules of `rules.ts` on each shop's deliveries, opens a row for a new problem and resolves
 * rows whose problem is gone. Safe to run twice. Read: open deliveries, those with an open row, and those changed in 7 days.
 */
export type CandidateRow = DeliveryFacts & { id: string };

export interface ExceptionRepo {
  candidates(q: Queryable, shopId: string, after: string | null, limit: number): Promise<CandidateRow[]>;
  apply(q: Queryable, shopId: string, deliveryId: string, kinds: readonly string[]): Promise<void>;
}

export const pgExceptionRepo: ExceptionRepo = {
  async candidates(q, shopId, after, limit) {
    const { rows } = await q.query<{
      id: string; status: string; failure_reason_code: string | null; address_incomplete: boolean; failed_times: number;
      last_news_at: Date | string; courier_statuses: string[]; booking_unknown: boolean;
    }>(
      `select d.id, d.status, d.failure_reason_code,
              (coalesce(o.shipping_address ->> 'pickup', 'false') <> 'true'
                 and (coalesce(o.shipping_address ->> 'city', '') = '' or coalesce(o.shipping_address ->> 'line1', '') = '')) as address_incomplete,
              (select count(*)::int from public.delivery_events e where e.shop_id = d.shop_id and e.delivery_id = d.id and e.to_status = 'failed') as failed_times,
              greatest(d.updated_at, coalesce((select max(t.created_at) from public.tracking_events t join public.delivery_jobs j on j.shop_id = t.shop_id and j.id = t.job_id
                                                where j.shop_id = d.shop_id and j.delivery_id = d.id), d.updated_at)) as last_news_at,
              array(select t.mapped_status from public.tracking_events t join public.delivery_jobs j on j.shop_id = t.shop_id and j.id = t.job_id
                     where j.shop_id = d.shop_id and j.delivery_id = d.id and t.mapped_status is not null order by t.occurred_at) as courier_statuses,
              exists (select 1 from public.delivery_jobs j join public.booking_attempts a on a.shop_id = j.shop_id and a.job_id = j.id
                       where j.shop_id = d.shop_id and j.delivery_id = d.id and j.status = 'held' and a.status in ('sent', 'uncertain')) as booking_unknown
         from public.deliveries d join public.orders o on o.shop_id = d.shop_id and o.id = d.order_id
        where d.shop_id = $1 and ($2::uuid is null or d.id > $2)
          and (d.status not in ('delivered', 'returned', 'cancelled') or d.updated_at >= now() - interval '7 days'
               or exists (select 1 from public.delivery_exceptions x where x.shop_id = d.shop_id and x.delivery_id = d.id and x.status = 'open'))
        order by d.id limit $3`,
      [shopId, after, limit],
    );
    return rows.map((r) => ({
      id: r.id, status: r.status, failureReason: r.failure_reason_code, addressIncomplete: r.address_incomplete, failedTimes: r.failed_times,
      lastNewsAt: new Date(r.last_news_at), courierStatuses: r.courier_statuses, bookingUnknown: r.booking_unknown,
    }));
  },
  async apply(q, shopId, deliveryId, kinds) {
    await q.query(
      "update public.delivery_exceptions set status = 'resolved', resolved_at = now() where shop_id = $1 and delivery_id = $2 and status = 'open' and kind <> all($3::text[])",
      [shopId, deliveryId, kinds],
    );
    if (kinds.length === 0) return;
    await q.query(
      `insert into public.delivery_exceptions (shop_id, delivery_id, kind) select $1, $2, unnest($3::text[])
       on conflict (shop_id, delivery_id, kind) where status = 'open' do nothing`,
      [shopId, deliveryId, kinds],
    );
  },
};

const PAGE = 200;

export interface DetectionDeps {
  tx: TxRunner;
  repo: ExceptionRepo;
  listShopIds(q: Queryable, after: string | null, limit: number): Promise<string[]>;
  now?: () => Date;
}

export async function runExceptionDetection(deps: DetectionDeps, ctx: { signal: AbortSignal; logger: { error(o: object, m: string): void } }): Promise<Record<string, number>> {
  const now = deps.now ?? (() => new Date());
  let shopCursor: string | null = null;
  let deliveries = 0;
  let failedShops = 0;
  while (!ctx.signal.aborted) {
    const after: string | null = shopCursor;
    const shops: string[] = await deps.tx.inJobTx(null, (q) => deps.listShopIds(q, after, PAGE));
    for (const shopId of shops) {
      if (ctx.signal.aborted) break;
      try {
        let cursor: string | null = null;
        do {
          const from: string | null = cursor;
          const rows: CandidateRow[] = await deps.tx.inJobTx(shopId, async (q) => {
            const list = await deps.repo.candidates(q, shopId, from, PAGE);
            for (const row of list) await deps.repo.apply(q, shopId, row.id, exceptionsOf(row, now()));
            return list;
          });
          deliveries += rows.length;
          cursor = rows.length === PAGE ? (rows[rows.length - 1]?.id ?? null) : null;
        } while (cursor !== null && !ctx.signal.aborted);
      } catch (err) {
        failedShops += 1;
        ctx.logger.error({ shopId, err: safeErrorMessage(err) }, "exception detection failed for one shop; the others go on");
      }
    }
    if (shops.length < PAGE) break;
    shopCursor = shops[shops.length - 1] ?? null;
  }
  return { deliveries, failedShops };
}
