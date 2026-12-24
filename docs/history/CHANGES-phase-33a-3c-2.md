# Phase 33A-3c-2: earlier messages, forged identity tests, hand-off rules, cross scope cases, written, partly run in a stand-in

Seventh and last step of phase 33A (brief item 373). Report of 33A-3c-1: `docs/history/CHANGES-phase-33a-3c-1.md`.

## What changed
- `backend/src/modules/ai/runtime/customer-prepare.ts`: `earlierLines` and the new window (10 messages, 500 characters). The history is now the rules, the earlier messages, the customer's words. `pg.ts`: type only (`listMessages`).
- `runtime/delegation.ts`: `checkHandoff` and `MAX_DELEGATION_DEPTH`, pure, used by nothing yet. `tools/registry.ts`: a tool key that starts with `agent.` or contains handoff, hand_off, delegate or spawn cannot be registered.
- `runtime/eval-set.ts`: four new hard cases in `agent_step_v1` (13 cases, 8 hard).
- `runtime/index.ts`: exports.
- Tests: new `forged.test.ts`, `delegation.test.ts`, `delegation.guard.test.ts`; changed `customer-prepare.test.ts`, `customer.guard.test.ts`, `eval-set.test.ts`.
- docs/05 section 7.1f, docs/06 row 33A-3c-2, PROJECT-BRIEF.md (items 376 to 378, state block, plan rows).

## Not changed
No migration, route or screen. Nothing calls `startAgentRun`, no tool is registered, so no run starts. The old reply pipeline still answers every customer message.

## Moved to 33B
The merchant assistant `prepare` and the principal of a merchant run. A merchant run has no message source until the threads of 33B exist (item 376).

## Behaviour to know
An earlier reply's price is not a fact for a new answer: the agent must get it again from a tool result. The `agent_step_v1` set hash changed, so a prompt evaluated earlier must be evaluated again (none exists yet).

## Checked / not run
29 new tests passed in plain node (stand-in for vitest, zod 4 API). The wider run over `modules/ai`, `isolation` and `jobs`: 879 passed, 25 failed; the same 25 fail on the unchanged 33A-3c-1 tree, so they are gaps of the stand-in. NOT run: real vitest, typecheck, lint, knip, any SQL, the worker start.
