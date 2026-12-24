-- Phase 154: a short list of facts about a database, one "key=value" line each, sorted. Run on the SOURCE when a backup is taken (backup.sh) and on the RESTORED copy in a drill (restore-drill.sh);
-- the two lists are then compared. psql -At -f manifest.sql. Read-only. Written without a database: NOT run yet.
--   struct.*  how the database is built: a difference after a restore is a failure.
--   rows.*    how much data there is: a difference is shown for a person to judge (the source may have changed while the backup ran).
--   time.*    the newest row of three busy tables: the age of the backup (RPO) is the backup start time minus these.
select k || '=' || coalesce(v, '') as line
from (
  select 'struct.public_tables' as k, (select count(*) from pg_tables where schemaname = 'public')::text as v
  union all select 'struct.private_tables', (select count(*) from pg_tables where schemaname = 'private')::text
  union all select 'struct.public_tables_with_rls', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity)::text
  union all select 'struct.policies', (select count(*) from pg_policies where schemaname in ('public', 'private'))::text
  union all select 'struct.public_indexes', (select count(*) from pg_indexes where schemaname = 'public')::text
  union all select 'struct.definer_functions', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prosecdef)::text
  union all select 'struct.triggers', (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and not t.tgisinternal)::text
  union all select 'rows.auth_users', (select count(*) from auth.users)::text
  union all select 'rows.customers', (select count(*) from public.customers)::text
  union all select 'rows.messages', (select count(*) from public.messages)::text
  union all select 'rows.orders', (select count(*) from public.orders)::text
  union all select 'rows.payments', (select count(*) from public.payments)::text
  union all select 'rows.inventory_levels', (select count(*) from public.inventory_levels)::text
  union all select 'rows.audit_logs', (select count(*) from public.audit_logs)::text
  union all select 'rows.webhook_events', (select count(*) from private.webhook_events)::text
  union all select 'time.newest_message_at', (select to_char(max(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from public.messages)
  union all select 'time.newest_audit_at', (select to_char(max(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from public.audit_logs)
  union all select 'time.newest_webhook_event_at', (select to_char(max(received_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from private.webhook_events)
) t
order by k;
