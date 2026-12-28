# Phase 232: phone screen "Plan and usage"

## Built
- mobile/src/components/billing-panel.tsx, wired in mobile-shell. Menu entry now web and mobile. Nav test updated.

## Tested
- Syntax check of the changed files only.

## NOT tested
- Typecheck, lint, vitest, mobile bundle, device or emulator, CI.

## Open problems
1. From 230: the end of a paid period is not enforced and counters do not restart by themselves.
2. Date format and Urdu direction are not checked on a device.
