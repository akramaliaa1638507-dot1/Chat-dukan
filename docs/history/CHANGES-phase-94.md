# Phase 94 (old name 33D part 5): the report narrative; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. What was built (no migration)
New folder `backend/src/modules/ai/platform-narrative/`:
- `schema.ts`: answer format `report_narrative_v1` (headline and 1 to 8 points), the stored text format.
- `consistency.ts`: the check. Every figure of the narrative must be a figure of the tables the model saw; no markup, link or shop id; at most 4,000 characters.
- `input.ts`: the tables cut for the model (60 rows a section, then 20, then refuse) and the input text (one JSON line per part).
- `narrate.ts`: one platform gateway call, then the check. Never throws, never stores.
- `store.ts`: the two worker-only functions of migration 39 (store once per kind and period, finish with the narrative).
- `produce.ts`: build figures, store, narrate, store an accepted narrative. A report that already exists is left alone (no model call). A rejected or missing narrative means tables only.
- Small fix: `platform-reports/index.ts` now also exports the `Cell` type (found by a typecheck).
- Docs: docs/05 section 9.7b (with a suggested prompt text). Brief: item 415, tables, log. `knip.json` ignores the new index (nothing calls it before phase 95).

## 2. Tested
Plain node stand-in: 37 new tests (consistency 12, input 4, narrate 5, produce 5, store 5, guard 7) pass, with the phase 91 and 93 tests. A typecheck with tsc (stub for `pg` and `vitest` only) of the new module, the gateway files and the new tests found one real error (the missing `Cell` export), now fixed, and nothing else.

## 3. NOT tested
Real vitest, lint, knip, any database, any provider call, the SQL functions of migration 39 as called here.

## 4. What you must do before a first narrative
1. Add the route `report_narrative` (model with a USD price, allowed kind `company_assistant`).
2. Write the shared prompt for the task `report_narrative` (suggested text in docs/05 section 9.7b), approve it by hand.
3. Add the platform budget row (USD) and set the platform agent `active` (from phase 93).

## 5. Known limits
- The check is best effort: it stops invented numbers, not a wrong sentence.
- A report whose narrative failed stays tables only; nothing retries it (phase 95 decides).
- There is no way yet for the worker to find the platform agent id: the report job (phase 95) needs a small read function for it.

## 6. Next
Phase 95: the scheduled job, the email delivery, the failure alert and the 12 month purge.
