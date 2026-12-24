# Phase 33B-3e: assistant memory screen on the web; written, partly run in a plain node stand-in

Seventh part of phase 33B (brief items 393 and 394). Report of 33B-3d: `docs/history/CHANGES-phase-33b-3d.md`. No migration, no backend change.

## 1. What was built
- Shared: `api/ai-memory-endpoints.ts`, `hooks/use-ai-memory.ts`, English and Urdu texts (`aiMemory`, `memory_not_found`, `memory_exists`, `memory_full`).
- Web: `frontend/app/memory-panel.tsx`, shown under the chat on the assistant page. See the notes in the brief (item 393): read with `ai.use`, add, renew and delete with `ai.manage`, delete asks first, text checked with the shared rules.
- `screens.guard.test.ts` (6), docs/05 section 7.1l, docs/06 row.

## 2. Tested (plain node stand-in only)
The guard test (6) passed; English and Urdu keys and placeholders are identical; the new files have no syntax error.

## 3. NOT tested
Real vitest, typecheck, lint, knip, the Next.js build, a browser, Urdu right to left.

## 4. Open
No phone screen (step 33B-3f, can slip); no edit of the text of an item; the Urdu texts are not checked by the owner; no background purge; no `proposal` source (33C).
