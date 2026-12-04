# Phase 33B-3c: assistant memory store (backend only); written, partly run in a plain node stand-in

Fifth part of phase 33B (brief items 388 to 390). Report of 33B-3b: `docs/history/CHANGES-phase-33b-3b.md`. One migration, four routes, no screen.

## 1. What was built
- Migration 35 `ai_memory_items`: shop scope, human source only, 3 to 500 characters, 12 month expiry, at most 100 live items (guard under a lock), no email, no 9 digit run, no 32 character token, same text once per shop, hard delete. Rights: `app_api` select, insert, delete, update of `kind`, `content`, `expires_at`; `app_worker` select only.
- `shared/src/ai-memory/rules.ts` (pure text rules) and `schemas/ai-memory.ts` (strict request and answer schemas).
- `backend/src/modules/ai/memory/` (repo, service with an audit row per change that keeps no text) and `routes/ai-memory.ts`: `GET` (ai.use), `POST`, `PATCH` (change or renew), `DELETE` (ai.manage).
- Data map (`ai_memory_items` out of PLANNED, subject `shop`), isolation registry (table, 4 routes, mount), isolation suite list, `run-all.sh`, SQL test `supabase/tests/ai_memory_items.sql`, docs/01, docs/05 section 7.1j, docs/06.

## 2. What was tested (plain node stand-in only)
`rules.test.ts` 6, `service.test.ts` 9, `memory.guard.test.ts` 8 all passed. Written but not run: `routes/ai-memory.test.ts`, the changed `isolation.http.test.ts` and `data-map.guard.test.ts`.

## 3. NOT tested
Real vitest, typecheck, lint, knip, the migration and every SQL check, the worker start.

## 4. Problems still open
- No screen (web, phone) and nothing reads memory: the shop context does not use it (step 33B-3d, can slip).
- No Urdu or English text for the new error codes and text problems.
- No background purge of expired items (only when a person adds an item).
- No `proposal` source (phase 33C), no platform memory.
- The text rules stop only the obvious cases; a merchant can still type a customer name.
