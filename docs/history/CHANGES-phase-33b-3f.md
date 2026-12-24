# Phase 33B-3f: assistant memory screen on the phone; written, partly run in a plain node stand-in

Eighth and last part of phase 33B (brief items 395 and 396). Report of 33B-3e: `docs/history/CHANGES-phase-33b-3e.md`. No migration, no backend or shared change except one guard test.

## 1. What was built
- `mobile/src/components/memory-panel.tsx`: same section as the web (read with `ai.use`; add, renew, delete with `ai.manage`; delete asks first; shared text check; English and Urdu texts), the kind chosen with the `Choice` row.
- `mobile-shell.tsx` shows it under the chat in the assistant entry. `screens.guard.test.ts` has one new test (7 in all). docs/05 section 7.1l, docs/06 row.

## 2. Tested (plain node stand-in only)
The guard test (7) passed; the new TSX has no syntax error.

## 3. NOT tested
Real vitest, typecheck, lint, knip, the Expo build, a phone or emulator, Urdu right to left.

## 4. Open
No text edit of an item; Urdu texts not checked by the owner; no background purge; no `proposal` source (phase 33C); no live check that the model respects the memory line.
