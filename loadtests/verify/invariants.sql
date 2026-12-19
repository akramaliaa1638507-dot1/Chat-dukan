-- Phase 151: scenario (f) and a general check. Run as the database owner AFTER a load run in which the worker was killed and restarted, once the queue has drained:
--   psql "<staging connection string>" -f loadtests/verify/invariants.sql
-- Written without a database: NOT run yet. Every query below must return ZERO rows, except the two marked "information".
-- Names checked: webhook events (inbox), messages, stock levels and reservations, orders and payments (idempotency keys), stock ledger.

-- 1. Nothing is stuck: events not finished and not waiting for a retry (an expired lock after the drain means a job was lost).
select id, status, attempts, locked_until, next_attempt_at from private.webhook_events
 where provider_key = 'whatsapp' and ((status = 'processing' and locked_until < now() - interval '5 minutes') or status = 'dead');

-- 2. No message twice (the unique index messages_external_key must hold; a row here means a duplicate).
select shop_id, conversation_id, external_message_id, count(*) from public.messages
 where external_message_id is not null group by 1, 2, 3 having count(*) > 1;

-- 3. No order and no payment twice for one idempotency key, no stock change twice for one key.
select 'orders' as kind, shop_id, idempotency_key, count(*) from public.orders group by 2, 3 having count(*) > 1
union all select 'payments', shop_id, idempotency_key, count(*) from public.payments group by 2, 3 having count(*) > 1
union all select 'inventory_movements', shop_id, idempotency_key, count(*) from public.inventory_movements group by 2, 3 having count(*) > 1;

-- 4. Stock never negative, and the reserved number equals the active reservations of that variant.
select shop_id, variant_id, on_hand, reserved from public.inventory_levels where on_hand < 0 or reserved < 0 or reserved > on_hand;
select l.shop_id, l.variant_id, l.reserved as level_reserved, coalesce(r.active, 0) as active_reservations
  from public.inventory_levels l
  left join (select shop_id, variant_id, sum(quantity) as active from public.stock_reservations where status = 'active' group by 1, 2) r
    on r.shop_id = l.shop_id and r.variant_id = l.variant_id
 where l.reserved <> coalesce(r.active, 0);

-- 5. A reservation is live only while it has no finish time, and a finished one has one (the table check holds; a row here is a broken row).
select id, status, finished_at from public.stock_reservations where (status = 'active') <> (finished_at is null);

-- Information A: how many events were run again after the kill (attempts above 1 shows the job was taken over).
select count(*) filter (where attempts > 1) as rerun_events, count(*) as all_events, count(*) filter (where status = 'processed') as processed
  from private.webhook_events where provider_key = 'whatsapp';
-- Information B: events by status.
select status, count(*) from private.webhook_events where provider_key = 'whatsapp' group by 1 order by 1;
