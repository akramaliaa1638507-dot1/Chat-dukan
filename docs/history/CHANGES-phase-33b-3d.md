# Phase 33B-3d: assistant memory in the context (no migration, no screen); written, partly run in a plain node stand-in

Sixth part of phase 33B (brief items 391 and 392). Report of 33B-3c: `docs/history/CHANGES-phase-33b-3c.md`.

## 1. What was built
- `modules/ai/context/memory-context.ts`: builds ONE history line from the shop's live memory items (role `user`, never a fact, at most 20 items, 300 characters each, 2500 in all, no id, author or date) and reads them with a single `select`.
- `merchant-prepare.ts` (optional `memory`), `pg.ts` and `worker.ts` pass it in. The customer chat does not read memory.
- Tests: `memory-context.test.ts` (6), 3 new in `merchant-context.test.ts`; one pinned line of `handler.guard.test.ts` updated. docs/05 section 7.1k, docs/06 row.

## 2. Tested (plain node stand-in only)
`memory-context.test.ts` 6 and `merchant-context.test.ts` 6 passed.

## 3. NOT tested
Real vitest, typecheck, lint, knip, the worker, a live model check.

## 4. Open
No screen (web, phone), no Urdu or English text for the memory error codes (step 33B-3e, can slip); no background purge; no `proposal` source (33C).
