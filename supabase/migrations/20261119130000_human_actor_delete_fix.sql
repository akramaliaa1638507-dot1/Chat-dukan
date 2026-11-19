-- Fix: private.require_human_actor() cancelled every DELETE it guarded.
--
-- The function ended with "return new". On a DELETE, NEW is null, and a BEFORE ROW trigger that returns null skips that row. So
-- "delete from public.shop_languages" (the only table that uses this guard on DELETE) deleted nothing and raised no error. The settings
-- service replaces the language set by delete then insert, so the insert would then hit the "one dashboard language" key (found by
-- supabase/tests/settings.sql). The check itself (only a human request may change the table) is unchanged.
create or replace function private.require_human_actor() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'user' then
    raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
