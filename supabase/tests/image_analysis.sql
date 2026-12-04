-- Phase 32B: checks for migration 20261122130000_image_analysis.sql (the column `message_media.analysis` and who may write it).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/image_analysis.sql
-- One transaction, rolled back. Catalog checks only (no fixtures). Written without a database: NOT run yet.

begin;

do $$
begin
  -- 1. The column exists, is jsonb and may be null.
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'message_media' and column_name = 'analysis' and data_type = 'jsonb' and is_nullable = 'YES') then
    raise exception 'message_media.analysis must be a nullable jsonb column';
  end if;

  -- 2. Only the worker may write it; the API role and the anonymous role may not.
  if not has_column_privilege('app_worker', 'public.message_media', 'analysis', 'UPDATE') then raise exception 'app_worker must be able to write analysis'; end if;
  if has_column_privilege('app_api', 'public.message_media', 'analysis', 'UPDATE') then raise exception 'app_api must NOT be able to write analysis'; end if;
  if has_column_privilege('anon', 'public.message_media', 'analysis', 'UPDATE') or has_column_privilege('authenticated', 'public.message_media', 'analysis', 'UPDATE') then
    raise exception 'anon and authenticated must NOT be able to write analysis';
  end if;

  -- 3. The check keeps it to an object of at most 4096 bytes.
  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.message_media'::regclass and c.contype = 'c'
       and pg_get_constraintdef(c.oid) like '%jsonb_typeof(analysis)%' and pg_get_constraintdef(c.oid) like '%4096%'
  ) then
    raise exception 'the check on analysis (object, at most 4096 bytes) is missing';
  end if;
end $$;

rollback;
