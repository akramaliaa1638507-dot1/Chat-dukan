# supabase

SQL migrations, RLS policies and seed data. Supabase CLI SQL files here are the only source of truth for the database schema.
Migrations written in phase 4B (not yet run against a real database).

## Auth setup (owner, before testing phase 4A)
1. Create a Supabase project. Region: choose the one closest to your customers (decision pending, brief section 9).
2. Authentication > Sign In / Providers > Email: keep "Confirm email" ON.
3. Authentication > URL Configuration: set Site URL to the web app address.
4. Project Settings > JWT Keys: the API accepts only asymmetric signing keys (ES256 or RS256). Verify the project uses them.
5. Copy the project URL and the publishable (or legacy anon) key into the environment settings of backend, web and mobile (see each `.env.example`). Never copy the secret or service_role key into web or mobile.

## Database setup (owner, phase 4B)
Not tested yet. Do it on a NEW, empty development project first, never on data you care about.
1. Run the three files in `migrations/` in order (file names start with a timestamp). Option A: Supabase CLI `supabase db push` (needs a computer). Option B: Dashboard > SQL Editor, paste each file and run it, one at a time, in order.
2. Give the backend role a login. In the SQL Editor run (choose your own long random password, do not commit it):
   `alter role app_api with login password '<long random password>';`
3. Build `DATABASE_URL` for the backend with that role, not with `postgres`: Dashboard > Connect > Transaction pooler shows the host and port. The pooler user name is usually `app_api.<project-ref>` (verify in the dashboard). Use `?sslmode=require` if the connection needs it. Set it as `DATABASE_URL` in the backend environment. The API refuses to start if the role can bypass row level security.
4. Optional check: `tests/isolation.sql` runs inside one transaction and rolls back. Best on a local Supabase (`psql -v ON_ERROR_STOP=1 -f supabase/tests/isolation.sql`). It may also work pasted into the SQL Editor of the development project (not verified). Success prints `ALL ISOLATION CHECKS PASSED`.
5. To lock a user out until the admin panel exists (phase 52): `update public.profiles set status = 'disabled' where user_id = '<id>';` Also ban the user in Authentication so new sign-ins stop.


## Phase 5 setup (owner, not tested yet)
1. Run the new file `migrations/20261031120000_account_security.sql` after the three earlier files (same way as before). It adds one function; no table.
2. Authentication > Multi-Factor (the dashboard name may differ): turn ON the TOTP (authenticator app) factor. Without it the app shows "not turned on for this service yet".
3. Authentication > URL Configuration > Redirect URLs: add `http://localhost:3000/auth/reset` and, later, `https://<your web address>/auth/reset`. Without this the reset link does not open the reset page.
4. Keep "Confirm email" ON (phase 4A step 2). Backend setting `REQUIRE_VERIFIED_EMAIL=true` is the second lock.
5. Supabase's built-in email sender is for testing only (very few emails per hour). Before real users, connect your own SMTP in Authentication > Emails (SMTP settings).
6. Optional check: `psql -v ON_ERROR_STOP=1 -f supabase/tests/account_security.sql` on a LOCAL Supabase. Success prints `account_security checks passed`. If an insert fails because a column of `auth.mfa_factors` differs in your version, adjust the insert in that file first.
7. Lost device (no recovery codes exist): remove that user's factor by hand in the dashboard (Authentication > Users) or SQL (`delete from auth.mfa_factors where user_id = '<id>'`; not verified), after you have confirmed the person's identity another way.

## Phase 6 setup (owner, not tested yet)
1. Run the new file `migrations/20261101120000_audit_and_secrets.sql` after the four earlier files (same way as before). It adds `audit_logs`, `integration_accounts`, `private.integration_credentials` and one function.
2. Make the master key (do this on your own device, not in a chat or a file in git): `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. In the backend environment (Railway variables) set `SECRETS_KEYS=main:1:<that value>` and `SECRETS_ACTIVE_KEY=main:1`. Production refuses to start without them.
3. IMPORTANT: save a copy of that key in a password manager or another safe place that is not Railway. If it is lost, every stored integration secret is lost. Never paste it into a chat, a ticket or git.
4. Optional check: `psql -v ON_ERROR_STOP=1 -f supabase/tests/audit_and_secrets.sql` on a LOCAL Supabase. Success prints `audit_and_secrets.sql: all checks passed`.
5. Nothing uses credentials yet (integrations start in phase 17 and 22), so the key can be set now without any visible change. Key rotation steps are in docs/03 section 18.

## Phase 8 setup (owner, not tested yet)
1. Needs a LOCAL Supabase (`supabase start`, a computer is required; the dashboard SQL Editor may work for single files but is not verified). All five migrations applied.
2. Run everything: `supabase/tests/run-all.sh "postgresql://postgres:postgres@127.0.0.1:54322/postgres"` (the exact local connection string is printed by `supabase start`). Success prints `all SQL checks passed`. Run it again after every later phase that adds a migration.
3. A new table makes `isolation_suite.sql` fail until it is added to the registry block there AND to `backend/src/isolation/registry.ts` (CI checks both lists are equal).

## Phase 8A setup (owner, not tested yet)
1. Run `migrations/20261102120000_ai_governance.sql` after the five earlier files. It creates the role `app_platform_ai` (no login), four AI tables, `private.admin_users` and one function. Nothing visible changes in the apps.
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `ai_governance.sql`).
3. Do NOT give `app_platform_ai` a password or a login: nothing uses it until phase 33D.
4. Emergency AI switch (later, when AI exists): set `AI_DISABLED_SCOPES=all` on the host and restart.

## Phase 9 setup (owner, not tested yet)
1. Run `migrations/20261103120000_privacy.sql` after the six earlier files. Nothing changes in the apps except the new Privacy panel for owners and admins.
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `privacy.sql`).
3. Nothing to configure. Export and deletion stay unavailable until customers exist (phase 19).

## Phase 10 setup (owner, not tested yet)
1. Run `migrations/20261104120000_onboarding.sql` after the seven earlier files. It adds one table for the wizard answers, one function that activates a shop, and one table of create-shop keys.
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `onboarding.sql`).
3. Nothing to configure. The first time you create a shop in the app, the setup wizard appears.

## Phase 11 setup (owner, not tested yet)
1. Run `migrations/20261105120000_settings.sql` after the eight earlier files (tables for settings and languages, one function for name, time zone and language).
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `settings.sql`).
3. Nothing to configure.

## Phase 15 setup (owner, not tested yet)
1. Run `migrations/20261109120000_inventory.sql` after the twelve earlier files (three stock tables and a unique key on product variants).
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `inventory.sql`).
3. For the real concurrency test set `TEST_DATABASE_URL` to the same local connection string and run the backend tests.
4. Nothing to configure. Stock appears under Stock in the menu; a variant has no stock until someone counts it.
## Phase 16 setup (owner, not tested yet)
1. Run `migrations/20261110120000_public_catalog.sql` after the thirteen earlier files (two functions, no table).
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `public_catalog.sql`).
3. Nothing to configure. A shop's catalog page is OFF until its owner turns it on under Catalog link in the web menu. The link is `<web address>/c/<shop slug>`.

## Phase 17 setup (owner, not tested yet)
1. Run `migrations/20261111120000_webhook_inbox.sql` after the fourteen earlier files (one table, six functions).
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `webhooks.sql`).
3. Nothing to configure yet: no provider is registered, so `/webhooks/<anything>` answers 404. When a provider is added later its app secret goes into the environment as `WEBHOOK_SECRET_<PROVIDER KEY IN CAPITALS>` (at least 16 characters; two values separated by a comma during a rotation).

## Phase 18 setup (owner, not tested yet)
1. Run `migrations/20261112120000_job_queue.sql` after the fifteen earlier files (one table, nine functions, schema `pgboss`).
2. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `job_queue.sql`).
3. Give the role `app_worker` a login and a long random password (comment in migration 0). Build the worker connection string from the DIRECT Supabase connection (port 5432, not the transaction pooler) and keep it only in the worker service as `WORKER_DATABASE_URL`.
4. In the Supabase dashboard check that the data API does not expose schema `pgboss` (exposed schemas must stay `public` only).
5. Install the new dependency (`pnpm install`; pg-boss, major 10) and read the note at the top of `backend/src/jobs/pg-boss-queue.ts`. Start the worker with `pnpm --filter @chatdukan/backend start:worker`. On first start pg-boss creates its tables in `pgboss`.

## Phase 19A setup (owner, not tested yet)
1. Confirm the database is PostgreSQL 15 or newer (the migration uses `on delete set null (column)`).
2. Run `migrations/20261113120000_customers_conversations.sql` after the sixteen earlier files (six tables, three triggers, one function, three foreign keys onto earlier tables). It needs no data change: no customer could exist before it.
3. Run all SQL checks again: `supabase/tests/run-all.sh "<local connection string>"` (now includes `customers.sql`; `privacy.sql` was changed to create a real customer first).
4. Nothing else to configure. No bucket, no provider, no key.

Realtime (phase 20): before using live inbox updates on a hosted project, open Dashboard, Realtime, Settings and turn OFF "Allow public access", so channels marked private are authorized by the policy of migration 18 (`inbox_signals_receive`). Local `supabase start` and CI work with the defaults.

