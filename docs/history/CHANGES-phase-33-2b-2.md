# Phase 33-2B-2: automatic pause, written, not run

Fourth step of phase 33. 33-2B-1 report: `docs/history/CHANGES-phase-33-2b-1.md`.

## What changed (`backend/src/modules/ai/gateway/`)
- `types.ts`: `RateAnswer.pause` (optional) and the optional port `pause`.
- `gateway.ts`: a refusal by the rate limit that asks for a pause calls `ports.pause`; a failing pause is ignored and the call is refused as before.
- `sql-ports.ts`: `rate` also counts the rate refusals of the last 10 minutes and answers `pause`; `pause` writes the shop's kill switch for this agent kind (ON only, only if released or missing, fixed reason `AUTO_PAUSE_REASON`); `CallRates.pauseAfterRefusals` (default 50, 0 = off).
- `config.ts`: `AI_AUTO_PAUSE_REFUSALS`. `worker.ts` passes it.
- Tests: new cases in `gateway.rate.test.ts`, `sql-ports.rate.test.ts`, `gateway.rate.guard.test.ts` (three old rows of the rate test changed by hand to include `recent_refusals`); `supabase/tests/ai_run_conversation.sql` extended with the worker rights.
- docs/02 section 68, docs/06 row 33-2B-2, PROJECT-BRIEF.md (items 348 to 350).

## Not changed
No migration. The release of a switch stays human only (33-1 route). No notification to the merchant, no audit entry.

## Behaviour to know
The pause is per agent kind of one shop. It triggers on repeated rate refusals only, not on cost.

## Checked / not run
Only a syntax transpile. NOT run: vitest, typecheck, lint, knip, the SQL.
