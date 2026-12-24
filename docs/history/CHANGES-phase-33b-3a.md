# Phase 33B-3a: assistant chat on web, shared endpoints, hooks and logic; written, never built in a browser

Third part of phase 33B (brief items 379, 382, 386). Report of 33B-2: `docs/history/CHANGES-phase-33b-2.md`. No server change, no migration.

## 1. What was built
- Shared: `api/ai-assistant-endpoints.ts`, `hooks/use-ai-assistant.ts` (threads, messages with polling, create, rename or archive, delete, send), `ai-assistant/logic.ts` (waiting, poll delay, late answer, merge, label).
- Web: `frontend/app/assistant-panel.tsx` and page `/dashboard/assistant`; menu entry `assistant` (needs `ai.use`, web only).
- Texts `aiAssistant.*` and five error texts in English and Urdu.
- Docs: docs/05 section 7.1i, docs/06 row, PROJECT-BRIEF.md item 386.

## 2. What was tested (plain node stand-in only)
`logic.test.ts` 6, `screens.guard.test.ts` 6, `nav.test.ts` 12 (one list changed on purpose). The shared tests over `src` fail in the same 8 files before and after.

## 3. NOT tested
Real vitest, `next build`, typecheck, lint, knip, any browser, the right-to-left layout.

## 4. Problems still open
- The phone screen (33B-3b) and the memory store (33B-3c).
- The assistant has no tool and no stale check (item 383).
- The Urdu texts were written by Claude and need the owner's reading.
