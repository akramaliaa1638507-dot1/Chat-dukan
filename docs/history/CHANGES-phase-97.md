# Phase 97 (old name 33D part 8): the admin routes; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Report of phase 96: `docs/history/`. With this phase old 33D (phases 89 to 97) is complete in code.

## 1. What was built
- `backend/src/routes/admin-company-ai.ts` at `/v1/admin/company-ai`: `GET /me`, `GET /reports`, `GET /reports/:id`, `GET /costs`, `POST /costs`, `POST /costs/:id/correct`.
- `shared/src/admin-company-ai.ts`: strict request schemas and answer schemas (snake case).
- Wiring: `AppDeps.platformAdminService` in `app.ts` (503 until the database is set), real service in `server.ts`.
- The person is only the sign-in token. A user id, shop id or `entered_by` in a request is a 422. Every refusal of the database is the same 403.
- Docs: docs/02 section 72, docs/05 section 9.7d, docs/06. Brief item 418. No migration.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: route test 9, route guard 5.

## 3. NOT tested
Everything: vitest, typecheck, lint, knip, any database.

## 4. Open
1. Nothing from old 33D has ever run. The first real run (migrations 39 to 44, SQL tests, vitest, typecheck) is overdue and will find errors.
2. Your tasks: your row in `private.admin_users` (item 417), the report setup and env values (items 415, 416).
3. Likely first failures: item 418.

## 5. Next
Phase 98 (old 34), the next planned phase in docs/04.
