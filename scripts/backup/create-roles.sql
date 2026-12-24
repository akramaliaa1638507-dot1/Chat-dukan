-- Phase 154: the database roles a restored copy needs BEFORE the restore. pg_dump does not carry roles (they belong to the server, not to one database), but the dump's grants and
-- policies name them. Run by restore-drill.sh on the NEW empty drill database. The three app roles are the ones of migrations 1 and 8A (same settings); the Supabase roles are created
-- only when missing (a plain PostgreSQL drill target does not have them; a Supabase one does). Written without a database: NOT run yet.
do $$
declare r text;
begin
  foreach r in array array['app_api', 'app_worker', 'app_platform_ai'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin noinherit nobypassrls', r);
    end if;
  end loop;
  foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'supabase_admin'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end
$$;
