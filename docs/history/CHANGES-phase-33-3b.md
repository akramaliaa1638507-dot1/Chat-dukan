# Phase 33-3B: AI limits screen on the phone, written, not run

Last step of phase 33 (33-1, 33-2A, 33-2B-1, 33-2B-2, 33-3A, 33-3B). 33-3A report: `docs/history/CHANGES-phase-33-3a.md`.

## What changed
- `mobile/src/components/ai-limits-panel.tsx`: cost, pause switches, spending limits, with the shared hooks, money logic and texts of 33-3A.
- `mobile/src/components/mobile-shell.tsx`: the case for the place `ai_limits`.
- `shared/src/navigation/nav.ts`: the place `ai_limits` is now on web and mobile; `nav.test.ts` changed.
- `shared/src/ai-limits/screens.guard.test.ts`: checks the phone panel (permission, hooks, no web view, shell case, same text keys as web).
- docs/02 section 69, docs/06 row 33-3B, PROJECT-BRIEF.md (items 354 to 356).

## Not changed
No backend change, no migration, no new shared code.

## Known limits
Phone bar has one more place (overflow not tested). Urdu layout not seen on a device. No chart.

## Checked / not run
Syntax transpile only. NOT run: vitest, typecheck, lint, knip, the phone bundle, a device.
