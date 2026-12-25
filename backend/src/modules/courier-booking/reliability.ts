import type { Queryable, TxRunner } from "../../db/pool.js";
import { safeErrorMessage } from "../../jobs/errors.js";

/**
 * The nightly courier reliability counts (phase 176), over 30 and 90 days, from the delivery history. Failures caused by the customer
 * do not count against the courier. `on_time_bp` stays null: no promised delivery time is stored, so "on time" cannot be known.
 */
export const RELIABILITY_SQL = `
with outcome as (
  select d.courier_key, d.id, d.created_at as opened_at, e.to_status, min(e.created_at) as at
    from public.deliveries d
    join public.delivery_events e on e.shop_id = d.shop_id and e.delivery_id = d.id and e.to_status in ('delivered', 'failed')
   where d.shop_id = $1 and d.method = 'courier' and d.courier_key is not null and e.created_at >= now() - interval '90 days'
     and (e.to_status = 'delivered' or coalesce(e.reason_code, 'other') not in ('customer_unreachable', 'customer_not_home', 'customer_refused', 'payment_not_ready', 'address_not_found'))
   group by d.courier_key, d.id, d.created_at, e.to_status
), keys as (
  select courier_key from outcome
  union select courier_key from public.shop_courier_reliability where shop_id = $1
)
insert into public.shop_courier_reliability (shop_id, courier_key, window_days, delivered_count, failed_count, avg_delivery_minutes)
select $1, k.courier_key, w.days,
       count(o.id) filter (where o.to_status = 'delivered'),
       count(o.id) filter (where o.to_status = 'failed'),
       nullif(round(avg(extract(epoch from o.at - o.opened_at) / 60) filter (where o.to_status = 'delivered')), 0)::integer
  from keys k
 cross join (values (30), (90)) as w(days)
  left join outcome o on o.courier_key = k.courier_key and o.at >= now() - make_interval(days => w.days)
 group by k.courier_key, w.days
on conflict (shop_id, courier_key, window_days) do update
  set delivered_count = excluded.delivered_count, failed_count = excluded.failed_count,
      avg_delivery_minutes = excluded.avg_delivery_minutes, updated_at = now()`;

const PAGE = 200;

export interface ReliabilityDeps {
  tx: TxRunner;
  listShopIds(q: Queryable, after: string | null, limit: number): Promise<string[]>;
}

/** Shop by shop, each in its own transaction; one failing shop does not stop the others. Safe to run twice. */
export async function runCourierReliability(deps: ReliabilityDeps, ctx: { signal: AbortSignal; logger: { error(o: object, m: string): void } }): Promise<Record<string, number>> {
  let after: string | null = null;
  let shops = 0;
  let failedShops = 0;
  while (!ctx.signal.aborted) {
    const cursor: string | null = after;
    const page: string[] = await deps.tx.inJobTx(null, (q) => deps.listShopIds(q, cursor, PAGE));
    for (const shopId of page) {
      if (ctx.signal.aborted) break;
      try {
        await deps.tx.inJobTx(shopId, (q) => q.query(RELIABILITY_SQL, [shopId]));
        shops += 1;
      } catch (err) {
        failedShops += 1;
        ctx.logger.error({ shopId, err: safeErrorMessage(err) }, "courier reliability failed for one shop; the others go on");
      }
    }
    if (page.length < PAGE) break;
    after = page[page.length - 1] ?? null;
  }
  return { shops, failedShops };
}
