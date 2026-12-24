# Phase 33-3A: AI limits screen on web, written, not run

Fifth step of phase 33. 33-3 is split by Claude (brief item 351): 33-3A this step (shared layer and web), 33-3B the phone panel. 33-2B-2 report: `docs/history/CHANGES-phase-33-2b-2.md`.

## What changed
- `shared/src/api/ai-limits-endpoints.ts`, `shared/src/hooks/use-ai-limits.ts`: usage, budgets and switches (read and set), for the routes of 33-1.
- `shared/src/ai-limits/logic.ts`: exact money parsing and display, the budget form check, the three pause places and "paused by itself" detection.
- `shared/src/navigation/nav.ts`: place `ai_limits` (web only, needs `ai.manage`); `nav.test.ts` changed.
- `shared/src/i18n/resources/en.ts`, `ur.ts`: `aiLimits.*` and `nav.ai_limits`.
- `frontend/app/ai-limits-panel.tsx`, `frontend/app/dashboard/ai-limits/page.tsx`: cost, pause switches, spending limits.
- Tests: new `shared/src/ai-limits/logic.test.ts`, `screens.guard.test.ts`.
- docs/02 section 69, docs/06 row 33-3A, PROJECT-BRIEF.md (items 351 to 353).

## Not changed
No backend change, no migration. The phone panel comes in 33-3B.

## Behaviour to know
Pausing needs a typed reason. Resuming sends a fixed reason. A shop with no currency sees plain numbers.

## Checked / not run
Syntax transpile of all new files; the money logic was also run in plain node and passed. NOT run: vitest, typecheck, lint, knip, the web build, a browser.
