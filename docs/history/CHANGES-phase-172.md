# Phase 172: courier booking worker

New: `backend/src/modules/courier-booking/events.ts`, `reads.ts`, `handlers.ts`, `handlers.test.ts`.
Changed: `backend/src/worker.ts`, `PROJECT-BRIEF.md`, `docs/15-courier-booking.md`. Moved: `CHANGES-phase-171.md` to `docs/history/`. No migration, no route.

Owner decision: no automatic courier switch. Later (after phase 173): courier reliability job.
Tested: 13 tests (new and phase 171) with a stand-in for vitest. Not run: real vitest, SQL in `reads.ts`, full typecheck, lint, knip.
