# Phase 33-2A: AI cost estimate before a call, written, not run

Second step of phase 33 (33-1 done earlier). Phase 33-2 is split by Claude (brief item 342): 33-2A this step, 33-2B rate limits and automatic pause (migration), 33-3 screens. 32C report: `docs/history/CHANGES-phase-32c.md`.

## What changed (`backend/src/modules/ai/gateway/`)
- `cost.ts`: `estimateInputTokens`, `estimateCallCostMicro`, `IMAGE_INPUT_TOKEN_ALLOWANCE` (worst case, integer money, rounded up).
- `types.ts`: `RunLimits` and the optional port `limits`.
- `gateway.ts`: `estimateRefusal`, run after the prices and before the provider call, for text, image and voice transcription. Refusals are `over_budget` with reasons `run_limit`, `budget_estimate`, `limits_unavailable`, `estimate_failed`; one run row, no provider call.
- `sql-ports.ts`: `limits` reads the budget rows and what the period already spent (read only SQL).
- New tests: `gateway.limits.test.ts`, `sql-ports.limits.test.ts`, `gateway.limits.guard.test.ts`.
- docs/02 section 66, docs/06 row 33-2A, PROJECT-BRIEF.md (items 342 to 344).

## Not changed
No migration, no route, no screen. The recorded cost still comes from the real usage.

## Behaviour to know
The estimate is a worst case. A shop with a very low `max_run_micros` can be refused for a normal call.

## Checked / not run
Only a syntax transpile of the six files. NOT run: vitest, typecheck, lint, knip, the SQL.
