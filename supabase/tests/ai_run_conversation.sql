-- Phase 33-2B-1 and 33-2B-2: checks for migration 20261122140000_ai_run_conversation.sql (the column `ai_runs.conversation_id`) and the rights the automatic pause needs.
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_run_conversation.sql
-- One transaction, rolled back. Catalog checks only (no fixtures). Written without a database: NOT run yet.

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_runs' and column_name = 'conversation_id' and data_type = 'uuid' and is_nullable = 'YES') then
    raise exception 'ai_runs.conversation_id must be a nullable uuid column';
  end if;
  -- No foreign key: a run outlives the conversation.
  if exists (select 1 from pg_constraint c where c.conrelid = 'public.ai_runs'::regclass and c.contype = 'f' and pg_get_constraintdef(c.oid) like '%conversation_id%') then
    raise exception 'ai_runs.conversation_id must have no foreign key';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'ai_runs' and indexname = 'ai_runs_shop_conversation_created') then
    raise exception 'the index ai_runs_shop_conversation_created is missing';
  end if;
  -- The run table stays append only for the backend roles.
  if has_table_privilege('app_worker', 'public.ai_runs', 'UPDATE') or has_table_privilege('app_worker', 'public.ai_runs', 'DELETE') then
    raise exception 'app_worker must not update or delete ai_runs';
  end if;

  -- Phase 33-2B-2 (the automatic pause): the worker may insert a kill switch row and change only state, reason, set_by, set_at; never delete it.
  if not has_table_privilege('app_worker', 'public.ai_kill_switches', 'INSERT') then raise exception 'app_worker must be able to insert kill switches (automatic pause)'; end if;
  if not has_column_privilege('app_worker', 'public.ai_kill_switches', 'state', 'UPDATE') then raise exception 'app_worker must be able to update the state of a kill switch'; end if;
  if has_column_privilege('app_worker', 'public.ai_kill_switches', 'agent_kind', 'UPDATE') or has_column_privilege('app_worker', 'public.ai_kill_switches', 'shop_id', 'UPDATE') then
    raise exception 'app_worker must not change which switch a row is';
  end if;
  if has_table_privilege('app_worker', 'public.ai_kill_switches', 'DELETE') then raise exception 'app_worker must not delete kill switches'; end if;
end $$;

rollback;
