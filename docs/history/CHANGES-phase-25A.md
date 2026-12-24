# Phase 25: prompt versioning, structured outputs, validation (steps 25A, 25B and 25C)

Written without a runner, CI or database. Nothing was built or run. No real provider was called.

## Steps

| Step | What | Status |
|------|------|--------|
| 25A | Database and state rules: tables, states, approval gate, rollback, reader of active prompts, tests, docs | COMPLETE in code, not run |
| 25B | Answer formats in code, gateway prompt check and repair attempt, evaluation sets and runner, migration 28 | COMPLETE in code, not run |
| 25C | Nine routes, audit rows, evaluation job and handler, worker wiring, route registry, docs/02, tests | COMPLETE in code, not run |

## 1. What 25A built

- `supabase/migrations/20261121120000_prompt_versions.sql` (migration 27):
  - `prompt_versions`: shared (platform) and shop prompts, five states, version number and text hash set by the database, one active version per task, agent kind and scope.
  - `prompt_eval_runs`: one row per evaluation, written only by the worker; a finished row is frozen; a pass needs real cases and a score at the threshold.
  - Guard triggers: the legal moves are draft to evaluating, evaluating to draft, evaluating to approved, approved to active, retired to active (rollback), approved or active to retired (with a reason). The text is frozen after the draft state.
  - The gate: approval needs a PASSED run of exactly this version and this text, and an approver who is the signed-in person and holds `ai.approve` in the shop (platform rows: an active admin).
  - Activation retires the old active version in the same statement; a rollback retires the bad one.
  - `private.prompt_actor`, `private.prompt_approver_ok`, `private.ai_get_active_prompts` (worker only, fails closed).
  - Only a human request (or the owner role) changes versions; no agent and no worker can. No delete grant for anyone. Platform rows are invisible to the backend roles.
- `shared/src/prompts.ts`: states, scopes, outcomes, the table of legal moves, `canMovePrompt`, `evalRunPassesGate`, `scoreMilli`; exported from the shared index.
- `backend/src/modules/ai/prompts/`: `getActivePrompts` (reads through the definer function, checks the text against its hash, fails closed), `hashPromptText`, types.
- Isolation registry and data map updated (both tables, `shop_cascade`); `supabase/tests/isolation_suite.sql` and `run-all.sh` updated.
- Tests written: `supabase/tests/prompt_versions.sql`, `shared/src/prompts.test.ts`, `modules/ai/prompts/sql-ports.test.ts`, `modules/ai/prompts/prompts.guard.test.ts` (compares the SQL moves with the shared table).
- Docs: `docs/01` (new part at the end), `docs/05` (status line), `PROJECT-BRIEF.md` (items 263 to 268).

## 2. What was checked

Only syntax: every new TypeScript file was transpiled without errors, and the regular expressions of the guard test were run against the migration with plain Node (they find the same seven moves as the shared table). Nothing else.

## 3. What was NOT checked

- The migration was never run on PostgreSQL. The SQL check was never run.
- vitest was never run. No typecheck, no lint, no build.
- The most likely first failures are listed in brief item 267.

## 4. Problems still open

- Nothing from the scope of 25A is missing.
- 25B is not started: no routes, no runner, no structured output schemas, no gateway check, no audit rows (brief item 268).
- Owner task later: write the first shared prompt of each task (brief item 266).
- Decisions I took alone and you may change: brief item 264.

---

## Step 25B (code core)

### 1. What 25B built
- `modules/ai/prompts/output.ts`: `defineOutputSchema` (key, provider schema, Zod validator, owned by code; the database stores the key only).
- `modules/ai/prompts/compose.ts`: `composeSystemText` (shared text first, the shop text after it under a lower priority label) and the repair note.
- `modules/ai/gateway/gateway.ts`: new `callPrompt`. Order: identity, kill switch, budget, active prompt lookup (fail closed: no shared prompt, failed lookup or another answer format gives status `no_prompt`), route, prices, provider call, our validation. One repair attempt for an invalid answer (full call, own budget check, own run row, nothing of the bad answer sent back). `call` is unchanged for callers with their own system text.
- `modules/ai/gateway/sql-ports.ts`: the `getActivePrompts` port and the run row with the prompt ids.
- `modules/ai/prompts/evaluation.ts`: evaluation sets as plain data, `evalSetHash`, `runEvaluation`, `evaluateVersion` (a run is never left pending). `eval-ports.ts`: the SQL (worker, job transactions).
- Migration 28 `20261121130000_ai_runs_prompt_versions.sql`: `shared_prompt_id`, `shop_prompt_id`, `is_repair`, status `no_prompt`.
- Tests: `gateway.prompt.test.ts`, `prompts-core.test.ts`, `eval-ports.test.ts`, more guard tests in `prompts.guard.test.ts`, SQL check section 8; two existing tests updated for the new fields.
- Docs 01 and 05, brief items 269 to 273.

### 2. What was checked
Syntax of every changed TypeScript file, and the new and old guard regular expressions against the real files (plain Node). Nothing else.

### 3. What was NOT checked
Migration 28 and the SQL check were not run. vitest, typecheck, lint, prettier and build were not run (brief item 272).

### 4. Problems still open
- Nothing from the scope of 25B is missing.
- 25C: routes, audit rows, evaluation job and handler, worker wiring, route registry, docs/02.
- Open decision for the owner: how shared prompts get evaluated (brief item 270).
- Nothing calls `callPrompt` yet; real answer formats and evaluation sets come with phases 26 to 28.

---

## Step 25C (routes, audit, evaluation job)

### 1. What 25C built
- `routes/ai-prompts.ts`: nine routes under `/v1/shops/:shopId/ai/prompts`. `ai.manage`: list, detail, create draft, edit draft, submit to evaluation, revise (back to draft). `ai.approve`: approve, activate (also the rollback), retire. Registered in `isolation/registry.ts` and mounted in `app.ts`; the service is built in `server.ts`.
- `modules/ai/prompts/service.ts`: every move is one shop transaction with its audit row (ids, states and the text hash, never the text). Clear answers for the database codes of migration 27. `submit` queues the evaluation event in the same transaction and refuses a task without an evaluation set. `approve` takes the latest passed run of the exact text and the signed-in person; the request cannot name either.
- `modules/ai/prompts/repo.ts` (SQL), `eval-sets.ts` (the evaluation sets in code, EMPTY until phases 26 to 28), `eval-job.ts` (the handler for event `ai.prompt_eval`: judges the candidate text through the gateway, writes one result, or a finished error run with a reason).
- `worker.ts`: the gateway block moved above the handler registry; the handler is registered as an AI job (held back by the emergency AI switch).
- `shared/src/schemas/prompts.ts`: strict request schemas and answer schemas.
- Tests: `service.test.ts`, `eval-job.test.ts`, `schemas/prompts.test.ts`, more guard tests in `prompts.guard.test.ts`.
- Docs: `docs/02` section 48, brief items 274 to 276.

### 2. What was checked
Syntax of every changed TypeScript file, and the regular expressions of the new guard tests against the real files (plain Node): the nine routes with their permissions, the audit calls, the order of the checks in `submit`, the evaluation job rules. Nothing else.

### 3. What was NOT checked
vitest, typecheck, lint, prettier, build, the isolation HTTP tests and every SQL file were not run (brief item 276).

### 4. Problems still open
- Nothing from the scope of 25C is missing. Phase 25 is complete in code.
- Not built: screens for prompts; shared (platform) prompts on the API (brief item 270, owner decision); a purge of old versions.
- The gateway is not yet called with `callPrompt` by any feature, and the evaluation set registry is empty: both come with phases 26 to 28 and 33A.
