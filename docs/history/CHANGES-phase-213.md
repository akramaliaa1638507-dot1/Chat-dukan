# Phase 213: SMS database and send logic

## Built
- Migration 81, `modules/sms/send.ts` (not wired), tests, data map and isolation registry entries.

## Tested
- Node smoke run of the send logic.

## NOT tested
- Vitest, typecheck, lint, migration. CI for 183 to 213, migrations 72 to 81.

## Open
- Provider adapter and wiring (214), approval screen for our team (215). A failed SMS is not retried.
