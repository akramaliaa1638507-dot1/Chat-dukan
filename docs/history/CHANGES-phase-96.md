# Phase 96 (old name 33D part 7): the admin API, database side and service; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. The old phase 96 (admin routes) was split: 96 is this, 97 is the routes. Later numbers moved forward by 1. Report of phase 95: `docs/history/`.

## 1. What was built
- Your two answers (item 410) are used: cost entry needs an active admin with MFA; `finance` and `super_admin` may enter and correct costs.
- Migration 44 `20261205150000_platform_admin_api.sql`: `private.platform_admin_role()`, report list and read, cost list, enter and correct. Granted to `app_api` only. Nothing is deleted; a correction adds a new row.
- `backend/src/modules/platform-admin/`: `schemas.ts`, `repo.ts` (every call is a transaction of the signed-in person), `service.ts` (checks input, turns database refusals into 403, 404, 409, 422).
- Reports can be read by `finance`, `engineer`, `super_admin` (my assumption; not `support`).
- No route yet. Nothing calls the service until phase 97.
- Docs: docs/05 section 9.7d, docs/01, docs/06. Brief item 417.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: service 8, repo 3, guard 8, SQL test `platform_admin_api.sql`.

## 3. NOT tested
Everything: vitest, typecheck, lint, knip, migration 44, the SQL test.

## 4. Open
1. Add your own row to `private.admin_users` as the database owner (role `super_admin` or `finance`, MFA on). There is no screen for it yet.
2. Confirm: should `support` read reports? Path `/v1/admin/company-ai/...` instead of `/admin/v1/...`.
3. Likely first failures: item 417.

## 5. Next
Phase 97: the routes, shared answer schemas, wiring in `app.ts` and `server.ts`, route tests.
