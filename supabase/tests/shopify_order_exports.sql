-- Phase 189: checks for migration 74. Rolled back. NOT run yet.
begin;
do $$ begin
  if has_table_privilege('app_api', 'public.shopify_order_exports', 'insert') then raise exception 'the API must not write exports'; end if;
  if has_table_privilege('app_worker', 'public.shopify_order_exports', 'delete') then raise exception 'nobody deletes exports'; end if;
  if has_table_privilege('authenticated', 'public.shopify_order_exports', 'select') then raise exception 'no client access'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.shopify_order_exports'::regclass) then raise exception 'row level security is off'; end if;
end $$;
rollback;
