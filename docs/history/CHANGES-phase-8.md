# CHANGES: Phase 8, tenant isolation test suite (B)

Status: WRITTEN, not built, not typechecked with the real toolchain, not run against a database. Same state as phases 2 to 7 (no internet in the sandbox).

Dependency check: phase 8 needs shops, roles and RLS (4B), audit and credentials tables (6) and the limits (7). All are in the ZIP. Phase 8 does NOT need 8A; agent cases are written as far as possible without the agent tables (section 3).

## 1. What was built
- One registry, `backend/src/isolation/registry.ts`: every table (with kind and whether clients may read it), route (public, user, shop), storage bucket, job type and admin surface. Currently 12 tables, 8 routes, no buckets, jobs or admin surfaces.
- CI text guards (`isolation.guard.test.ts`, run on every `pnpm test`): a new table or route that is not classified fails the build; shop routes must use `requireShop` with their permission and apply the shop limit after it; nothing may be mounted under `/admin`; only registered tables may be granted to `authenticated`, never `anon`; tenant tables must have `shop_id` and a policy tied to the transaction's shop; storage use fails until a bucket is registered; the SQL registry block must equal the TypeScript registry.
- Database suite `supabase/tests/isolation_suite.sql`: catalog driven (fails on any unclassified table), RLS on everywhere, anon and client grants, no TRUNCATE for backend roles, cross-shop reads for `app_api` and `app_worker`, fail closed with no shop, cross-shop inserts refused, cross-shop updates change nothing, roles of another shop invisible, platform-scope audit rows invisible, conditional checks for the future role `app_platform_ai`. `supabase/tests/run-all.sh` runs all four SQL files.
- API matrix `isolation.http.test.ts`, driven by the registry: 401 without token; stranger, unknown shop and malformed id give the same 404; refusals leak nothing; 403 without permission; a member of two shops reads each separately and the store only receives the verified shop; shop ids in headers, query or body are ignored; user routes list only the caller's data; public routes carry no shop or person data.
- Transaction runner tests `db/pool.test.ts`: tenant settings are parameters and transaction-local, empty shop for user transactions, empty user for jobs, rollback and connection destruction on failure.
No application behavior was changed. No new dependency. Mobile and web: nothing (test phase); written reason: backend phase, no screens.
Docs: docs/03 section 20, supabase README, brief (row 8, assumption 20, items 64 to 68, log). Phase 7 report moved to `docs/history/`.

## 2. Tests and checks actually run
Stand-in runner (vitest shim on Node's test runner plus `tsx`; not in the ZIP):
1. `isolation.guard.test.ts` 13 of 13 passed, `db/pool.test.ts` 7 of 7 passed.
2. Mutation check: after adding an unclassified table to a migration and an unclassified route, the two matching guards FAILED as they should; reverted, all 13 pass.
3. Regression: the 88 earlier checks (phases 6 and 7) still pass.
4. Stub typecheck, strict, packages replaced by `any`: no error other than stub noise. NOT a real typecheck.

## 3. NOT run or verified, and not written
- `supabase/tests/isolation_suite.sql` and `run-all.sh` on a database (error codes and the role switching inside functions are from memory). The SQL is not part of CI.
- `isolation.http.test.ts` (needs supertest and jose), every older test, real typecheck, lint, build, CI.
- NOT WRITTEN (cannot be, the objects do not exist yet): forged agent scope, forged agent id, agent memory isolation, tool-call scope checks, Company AI denied on every table (only the conditional role check exists). docs/05 section 19 puts these in this phase; they are carried to phase 8A, which creates the agent tables. Also files (no storage yet), job isolation (no jobs yet) and admin isolation (no admin yet): only the guards that fire when the first one appears.

## 4. Problems still open
1. Old blockers unchanged: no Supabase project, migrations 1 to 5 never applied, CI never reported, mobile never opened on a phone.
2. Owner action: run `supabase/tests/run-all.sh` on a local Supabase once the project exists, and after every phase that changes the database.
3. The suite checks what the registry lists, not logic inside handlers.
4. Still open from earlier phases: master key backup decision (item 49), `TRUST_PROXY_HOPS` in production (item 58).

Phase 8 complete. Write next for phase 8A.
