# Phase 87 (old name 33C-4): the approval inbox on the web; written, partly run in a stand-in, NOT built or typechecked

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. What was built
- `frontend/app/proposals-panel.tsx`, shown first on the assistant page (`/dashboard/assistant`). Two lists: "Waiting for you" (Approve, which asks first, and Reject) and "Earlier" (the result; a failed one gives a plain sentence). Summary and input are shown as text; the input is in a "Details" fold.
- Who sees what: `ai.use` sees the lists; `ai.approve` sees the buttons. The server and the database decide again.
- Fresh data: joins the channel of phase 86 (`shop:<id>:proposals`), asks the list again after a signal, polls once a minute while live and every 15 seconds while down.
- Shared (so the phone screen of phase 88 only draws): `shared/src/ai-proposals/rules.ts`, `api/ai-proposals-endpoints.ts`, `hooks/use-ai-proposals.ts`, texts `aiProposals.*` and four error texts in English and Urdu.
- No new route, no migration, no backend change. No menu change.
- Docs: docs/05 section 7.2f. Brief: item 408, tables, log.

## 2. Tested
In the plain node stand-in: `rules.test.ts` 12, `screens.guard.test.ts` 7, `ai-memory/screens.guard.test.ts` 7 (untouched, still pass), `i18n.test.ts` 3.

## 3. NOT tested
Real vitest, typecheck (the stand-in has no React or Tanstack types), lint, knip, Next build, Playwright, a real browser, the real signal. Nobody has seen the screen. Open `/dashboard/assistant` once it builds.

## 4. Open
- No cancel button (the AI proposes, a person approves or rejects).
- No notification when a new request arrives and no count badge in the menu.
- The phone screen: phase 88.
