# Phase 33A-3b-2: the model port over the AI gateway, written, partly run in a stand-in

Fifth step of phase 33A. 33A-3b was split by Claude (brief item 366): 33A-3b-1 the `agent.run` job (report: `docs/history/CHANGES-phase-33a-3b-1.md`), 33A-3b-2 this step.

## What changed
- `backend/src/modules/ai/runtime/agent-step.ts`: answer format `agent_step_v1` (`kind`, `text`, `tool`, `input_json`; one tool call per answer), task and route `agent_step`.
- `runtime/render.ts`: tool list and history as ONE user text, one JSON line per message with its role; long messages cut, a whole text over 60000 characters refused.
- `runtime/tool-offer.ts`: which tools a model is told about (enabled grant, registered, scope, `execute`, `description`, not sensitive, schema fits). `runtime/grants-read.ts`: the select of enabled grants.
- `runtime/gateway-model.ts`: the model port. One `gateway.callPrompt` per step, wall time enforced with the loop's signal, refusals mapped to `stopped` or `failed`, gateway identity from the run.
- `runtime/eval-set.ts`: evaluation set `agent_step_v1` (9 cases, 4 hard), registered in `prompts/eval-sets.ts`.
- `runtime/handler.ts`: `model(ctx, run)` may be async. `runtime/pg.ts`: builds the gateway model from the run's grants and the real registry. `runtime/index.ts`: exports. `backend/src/worker.ts`: gives the handler the gateway.
- `tools/registry.ts`: optional `description` on a tool definition (one line, 1 to 300 characters).
- FIX TO AN EARLIER STEP (33A-2): `tools/store.ts` had `z.record(z.unknown())`, not valid in zod 4; now `z.record(z.string(), z.unknown())` (brief item 370 (i)).
- Tests: new `agent-step.test.ts`, `render.test.ts`, `tool-offer.test.ts`, `gateway-model.test.ts`, `eval-set.test.ts`, `gateway-model.guard.test.ts`; changed `handler.test.ts`, `handler.guard.test.ts`.
- docs/05 section 7.1d, docs/02 section 70, docs/06 row 33A-3b-2, PROJECT-BRIEF.md (items 370 to 372), the 33A-3b-1 report moved to `docs/history`.

## Not changed
No migration, no route, no screen. Nothing creates an `agent.run` event. `prepare` still returns null, so a run closes as `blocked` before any model call: no real AI call can happen from this step. No tool is registered, so a model is offered none.

## Behaviour to know
The cost of the first, failed try of a repaired answer is in `ai_runs` but not in the run's own counters (brief item 371 (a)). A final answer is not text-checked yet (33A-3c). The owner must add the `agent_step` route and prompt before the first real step.

## Checked / not run
61 new tests passed in plain node (esbuild bundle, a small stand-in for vitest, zod 4 API). The wider run of `modules/ai`, `isolation` and `jobs` passed 831 and failed 13, the same 13 as on the unchanged previous tree (stand-in gaps and two not investigated, item 372). NOT run: real vitest, typecheck, lint, knip, any SQL, the worker start.
