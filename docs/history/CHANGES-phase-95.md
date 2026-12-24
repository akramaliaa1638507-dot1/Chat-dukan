# Phase 95 (old name 33D part 6): the scheduled report job; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Report of phase 94: `docs/history/`.

## 1. What was built
- Migration 43 `20261205140000_platform_report_job.sql`: the worker may `set local role app_platform_ai`; `private.platform_report_agent()`, `private.platform_reports_to_deliver(days, limit)`, `private.purge_platform_reports()`, `private.purge_platform_ai_runs()` (system actor, worker only).
- `backend/src/modules/ai/platform-job/`: `repo.ts` (database side, role scoped figures), `schedule.ts` (4 daily kinds, 4 more weekly on Monday), `render.ts` (email text, alert text), `run.ts` (generate, deliver, purge, alert).
- Queue `maintenance.platform_reports`, every day 05:30 UTC. Wired in `catalog.ts`, `maintenance.ts`, `worker.ts`, isolation registry job types.
- New env `PLATFORM_OWNER_EMAIL` (`config.ts`, `.env.example`). Without it nothing is emailed.
- `knip.json`: the ignore of `platform-narrative/index.ts` removed (the job now calls it).
- Docs: docs/05 section 9.7c, docs/01, docs/02, docs/06. Brief item 416.

## 2. Tested
Nothing ran. The sandbox has no packages, so no vitest and no typecheck. Tests written: schedule 3, render 13, repo 8, run 18, job guard 10, migration guard 7, maintenance wiring 3, SQL test `platform_report_job.sql`.

## 3. NOT tested
Everything: real vitest, typecheck, lint, knip, migration 43, the SQL test, SendGrid, a real report.

## 4. Open
1. Owner tasks (item 415) plus `PLATFORM_OWNER_EMAIL`, `SENDGRID_API_KEY`, `EMAIL_FROM`. Until the AI side is ready, the owner gets a daily alert email once the owner address is set.
2. Confirm: one daily digest email; Monday weekly reports; shop ids cut to 8 characters in the email; no retry of a failed narrative.
3. Likely first failures: item 416.

## 5. Next
Phase 96: the admin routes (needs the two owner decisions of item 410).
