# Phase 33-2B-1: AI call rate limits, written, not run

Third step of phase 33. 33-2B is split by Claude (brief item 345): 33-2B-1 this step, 33-2B-2 automatic pause, then 33-3 screens. 33-2A report: `docs/history/CHANGES-phase-33-2a.md`.

## What changed
- Migration `20261122140000_ai_run_conversation.sql`: `ai_runs.conversation_id` (nullable uuid, no foreign key, partial index). Check: `supabase/tests/ai_run_conversation.sql` (added to `run-all.sh`).
- `gateway/types.ts`: `conversationId` on the call and the run record, `RateAnswer`, optional port `rate`.
- `gateway/gateway.ts`: `rateRefusal` right after the budget, for text, picture and voice. Refusal is `over_budget` with `shop_rate`, `conversation_rate` or `rate_unavailable`; one run row, no provider call.
- `gateway/sql-ports.ts`: `rate` (read only SQL, counts real calls), `DEFAULT_CALL_RATES` (120 a minute per shop, 40 an hour per conversation), `conversation_id` written in the run insert.
- `config.ts`: `AI_SHOP_CALLS_PER_MINUTE`, `AI_CONVERSATION_CALLS_PER_HOUR`. `worker.ts` passes them.
- The reply turn, the voice job and the picture job pass `conversationId`.
- Tests: new `gateway.rate.test.ts`, `sql-ports.rate.test.ts`, `gateway.rate.guard.test.ts`; changed `sql-ports.test.ts` (21 values), `images/job.test.ts`, `voice/handler.test.ts` (exact ctx).
- docs/02 section 67, docs/06 row 33-2B-1, data map note, PROJECT-BRIEF.md (items 345 to 347).

## Behaviour to know
The same limits for every shop. A big busy shop may need a higher `AI_SHOP_CALLS_PER_MINUTE`. A burst of parallel calls can go slightly over the limit.

## Checked / not run
Only a syntax transpile of the changed files. NOT run: vitest, typecheck, lint, knip, the migration, the SQL.
