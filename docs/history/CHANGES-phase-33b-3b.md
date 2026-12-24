# Phase 33B-3b: assistant chat on the phone; written, never run on a phone

Fourth part of phase 33B (brief items 379, 382, 386, 387). Report of 33B-3a: `docs/history/CHANGES-phase-33b-3a.md`. No server change, no migration.

## 1. What was built
- `mobile/src/components/assistant-panel.tsx`: the same chat as the web (threads, new chat, rename, archive, delete, send, polling for the answer) over the same shared hooks and texts; wired in `mobile-shell.tsx`.
- Menu entry `assistant` now on web and mobile.
- Both screens make the message key with `newIdempotencyKey` (works on old phones).
- Docs: docs/05 section 7.1i, docs/06 row, PROJECT-BRIEF.md item 387.

## 2. What was tested (plain node stand-in only)
`screens.guard.test.ts` 8, `nav.test.ts` 12. The shared tests over `src` fail in the same 8 files before and after.

## 3. NOT tested
Real vitest, Expo typecheck and build, lint, knip, any phone or emulator, the layout in either direction.

## 4. Problems still open
- The memory store (33B-3c).
- The assistant has no tool and no stale check (item 383).
- The Urdu texts need the owner's reading (item 386).
