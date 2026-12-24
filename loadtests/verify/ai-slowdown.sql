-- Phase 152, scenario (c): checks AFTER a webhook run (loadtests/webhook-burst.js) made while the mock provider was slow, failing or hanging. Run as the database owner, against STAGING:
--   psql "<staging connection string>" -v run=<RUN_ID of the run> -f loadtests/verify/ai-slowdown.sql
-- Written without a database: NOT run yet. Wait until the worker has drained the queue first (waiting = 0).
-- Pass when: (1) nothing is lost: every event of the run is processed (failed_or_dead = 0 and waiting = 0 after the drain); (2) the customers were not left without an answer or given
-- a made-up one: the replies of the run are only the fixed "the shop will reply shortly" texts (is_fixed_text = t), or none were sent because the reply waits for the merchant (the
-- reply code marks that case needs-merchant); a reply with is_fixed_text = f during the slowdown is a finding to look at.

select count(*) as events,
       count(*) filter (where status = 'processed') as processed,
       count(*) filter (where status in ('accepted', 'processing')) as waiting,
       count(*) filter (where status in ('failed', 'dead')) as failed_or_dead,
       count(*) filter (where attempts > 1) as rerun_events,
       round(percentile_cont(0.95) within group (order by extract(epoch from processed_at - received_at)) filter (where status = 'processed')::numeric, 1) as p95_seconds,
       round(max(extract(epoch from processed_at - received_at)) filter (where status = 'processed')::numeric, 1) as max_seconds
from private.webhook_events
where provider_key = 'whatsapp' and payload::text like '%wamid.LT' || :'run' || '-%';

-- Replies in the conversations that received the run's messages, after the first of them.
with inbound as (
  select conversation_id, min(created_at) as first_in
  from public.messages
  where external_message_id like 'wamid.LT' || :'run' || '-%'
  group by 1
)
select m.sender_type, m.delivery_status,
       (m.text in ('Thank you for your message. The shop will reply to you shortly.',
                   'Aap ke paighaam ka shukriya. Dukaan jald aap ko jawab degi.',
                   'آپ کے پیغام کا شکریہ۔ دکان جلد آپ کو جواب دے گی۔')) as is_fixed_text,
       count(*) as replies
from public.messages m join inbound i on i.conversation_id = m.conversation_id and m.created_at >= i.first_in
where m.direction = 'out'
group by 1, 2, 3
order by 1, 2, 3;
