# Phase 33C-3b-1: the worker runs an approved proposal once; written, partly run in a stand-in, NOT run on a database

Fourth part of phase 33C. 33C-3b did not fit one reply either, so it is split (announced before starting): 33C-3b-1 (this step) the execution, 33C-3b-2 expiry of undecided or approved proposals and the closing of lost `executing` rows (needs migration 37), 33C-3b-3 the realtime event. Reports of earlier steps: `docs/history/`. Step list: 33C-1, 33C-2, 33C-3a, 33C-3b-1 done; 33C-3b-2, 33C-3b-3, 33C-4 web inbox, 33C-5 phone inbox pending.

## 1. What was built
- An approval now writes the outbox event `ai.proposal_approved` in the same transaction (`proposals/events.ts`, `api-service.ts`); reject and cancel write none.
- `proposals/execute.ts`: `runApprovedProposal`. Transaction A re-validates everything as it is now (tool, input, approver still holds `ai.approve` and the tool's permission, agent, grant, kill switch, autonomy) and commits `executing`; transaction B runs the tool once in a savepoint with the key `proposal:<id>` and writes `executed` in the same transaction, or rolls the effect back and writes `failed` with a code. An expired approved proposal becomes `expired`.
- `proposals/exec-repo.ts` (SQL of the port, reuses the tool executor's agent, grant, kill switch and savepoint code), `proposals/handler.ts` (the outbox handler), `worker.ts` (registered, `ai: true`), `server.ts` (outbox given to the service).
- `ToolContext.effectKey` (new): `<runId>:<callIndex>` for a normal call, `proposal:<id>` for an approved proposal; the executor sets it.
- Tests: `execute.test.ts` (28), `exec-repo.test.ts` (7), `execute.guard.test.ts` (7); `api-service.test.ts` now 14 (outbox event cases); route test adapted.
- Docs: docs/05 section 7.2c, docs/02 job `ai.proposal_approved`, brief (items 403 and 404, tables, log).

## 2. Tested
In the plain node stand-in: `execute.test.ts` 28, `exec-repo.test.ts` 7, `execute.guard.test.ts` 7, `api-service.test.ts` 14, and every test file under `jobs`, `modules/ai` and `isolation` passes except `understanding/extract.test.ts` (missing `resolves` in my shim, code not touched).

## 3. NOT tested
Real vitest, typecheck, lint, knip, any SQL (`for update of p` with the subselect, `private.member_permissions` called by `app_worker`, the update by the worker), migration 36, `routes/ai-proposals.test.ts` (no supertest), `worker.ts` startup (the handler registry check runs only when the worker starts), a real sensitive tool, a real crash between A and B.

## 4. Open
- A proposal that stays `executing` (worker died between A and B) is never run again and never closed until 33C-3b-2. Also open until then: an `approved` or `proposed` proposal past its time is only closed when its event runs (approved) or never (proposed).
- No realtime event for the inbox (33C-3b-3).
- A `failed` proposal cannot be retried: the person has to ask the assistant again.
- No tool in the real registry is sensitive, so none of this has run against a real tool.
