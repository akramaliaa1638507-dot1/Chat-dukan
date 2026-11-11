# CHANGES phase 4B

## 1. What was built
- Database (`supabase/migrations`, 3 files): backend roles `app_api` and `app_worker` (no login yet, never bypass RLS), `private` schema and request-context helpers; reference tables (countries, languages, currencies, permissions) with seeds from the TypeScript registries; profiles, shops, roles, role permissions, memberships; system roles owner, admin, staff, rider as data; triggers (last owner cannot be removed, a role of another shop cannot be used); `private.create_shop()` (shop plus owner membership in one step, 5 shops per owner); RLS policies for Supabase clients (read only) and for `app_api` (user and shop from transaction settings).
- Backend: `pg` transaction runner that sets `app.user_id` and `app.shop_id` per transaction; startup refusal if the database role bypasses RLS; `IdentityStore` (PostgreSQL implementation); `loadProfile` (creates the profile, refuses disabled users with 403); `requireShop(permission)` (404 for non-members and unknown or malformed ids, 403 for a missing permission); routes `GET /v1/me` (now with profile fields), `GET /v1/me/shops`, `POST /v1/shops`, `GET /v1/shops/:shopId`; broken JSON and oversize bodies now give 400 and 413 instead of 500; 503 when `DATABASE_URL` is missing.
- `shared/`: permission keys and system role keys, shop schemas, POST in the API client, `getMyShops`, `createShop`, `useMyShops`, `useCreateShop`, `ActiveShopProvider` and `useActiveShop`, `pickActiveShop`, shared create-form validation, English and Urdu texts.
- Web and mobile: shop list with role and status, shop switcher (choice remembered on the device), create-shop form (name, country preselected when only one is enabled, time zone only when the country has several).
- Docs: docs/02 section 21, docs/01 section 16, supabase README (setup steps), backend README, brief (phase table, assumptions 13 and 14, open items 21 to 27, log).

## 2. What was tested
- Nothing was run. Only a syntax-only TypeScript parse of all four packages (no syntax errors found; this does not check types or imports).
- Tests WRITTEN but not run: 19 backend API tests with an in-memory store (forged shop id, other tenant gets 404, missing permission gets 403, disabled user, country not enabled, client-sent currency ignored, five-shop limit, broken JSON, no database), 4 slug tests, 8 checks that SQL seeds match the TypeScript registries and that every public table has RLS and a policy, 14 shared tests, and `supabase/tests/isolation.sql` (real database checks: tenant isolation for `app_api` and clients, fail-closed with no context, direct inserts refused, status cannot be changed by the API, last-owner rule, role of another shop, disabled user, shop limit).

## 3. What was NOT tested
- No SQL was run: not one migration, policy, trigger or function. The in-memory fake does NOT prove the SQL works.
- Not installed, built, typechecked, linted or run: backend, web or mobile. Dependency versions (`pg` 8, `@types/pg` 8) are from memory. Phase 2, 3 and 4A CI results are still not reported.
- Mobile screens never opened on a phone. Urdu texts not reviewed by a native speaker.
- Not verified: Supabase pooler user name format, whether `grant app_api to current_user` is allowed on hosted Supabase, `auth.uid()` behaviour in the isolation script, whether the SQL Editor can run `isolation.sql`.

## 4. Problems still open
- Owner actions: see `supabase/README.md` (run migrations on a NEW dev project, set the `app_api` password, set `DATABASE_URL`).
- No phase yet for inviting members, changing roles, custom roles, ownership transfer (brief item 24).
- Create shop is not idempotent yet (brief item 23).
- Deviation: RLS is enabled but not forced on identity tables (docs/01 section 16).
- Assumptions to confirm: brief section 7 items 13 and 14.
- If CI or the first run fails: send the error; Claude names the file first, then waits for it.
