# Phase 88 (old name 33C-5): the approval inbox on the phone; written, partly run in a stand-in, NOT built or typechecked

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`. With this phase, PHASE 33C IS COMPLETE IN CODE.

## 1. What was built
- `mobile/src/components/proposals-panel.tsx`, first on the assistant screen of the phone shell (`mobile-shell.tsx`). Same as the web screen of phase 87: waiting requests (Approve asks first, Reject is one tap), earlier requests with their result, a "Details" button that opens the input as plain text lines.
- Same permission rules (`ai.use` to see, `ai.approve` for the buttons), same hooks, rules and texts (English and Urdu) from the shared package, same live channel of phase 86 with the slow poll.
- No shared, backend, migration or route change.
- Tests: 4 phone checks added to `shared/src/ai-proposals/screens.guard.test.ts` (same rules, approve asks first and nothing leaves the app, text keys identical to the web, panel first in the shell). Docs: docs/05 section 7.2g. Brief: item 409, tables, log.

## 2. Tested
In the plain node stand-in: `screens.guard.test.ts` 11, `rules.test.ts` 12, `rtl.guard.test.ts` (every file of both apps, including the new panel) and the three neighbour screen guards pass.

## 3. NOT tested
Real vitest, typecheck (no React Native or Tanstack types in my stand-in), lint, knip, an Expo build, a device. Nobody has seen the screen.

## 4. Overdue (owner task)
A real typecheck, lint, test and build run for everything since the last real run. The brief lists CI checks still open for old phases 26 to 32B and 33-1, and the later phases were checked only in my stand-in. Where the last real run ended is not recorded in one place: please say. The longer this waits, the more errors will be found at once. Also not run: migrations 35 to 38.

## 5. Open
- No push notification when a request arrives and no count badge on the menu.
- Next: phase 89 (old 33D, the first reports of the company AI).
