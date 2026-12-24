# Phase 33C-2: proposal service (a sensitive tool call becomes an action proposal); written, partly run in a stand-in, NOT run on a database

Second part of phase 33C (33C-1 to 33C-5, brief item 397). Report of 33C-1: `docs/history/CHANGES-phase-33c-1.md`. Step list: 33C-1 database (done), 33C-2 service (this step, done), 33C-3 approve, reject, cancel API and execution and expiry (pending), 33C-4 web inbox (pending), 33C-5 phone inbox (pending).

## 1. What was built
- `backend/src/modules/ai/proposals/rules.ts`: pure rules. Which tools can never be a proposal, what a proposal input may hold (ids, enum values, numbers, booleans; never free text), the check of a sensitive tool's input schema (through its JSON schema, fails closed) and of the input value, the summary builder.
- `proposals/service.ts` (`createProposal` over a port) and `proposals/repo.ts` (the SQL of the port: shop lock, count, twin check, evidence, insert).
- `tools/executor.ts`: the `propose` port now returns `{ ok, proposalId }` or `{ ok: false, reason }`; a refusal is a `refused` call with that reason. `tools/store.ts`: the real executor now creates proposals, in the transaction of the call.
- `tools/registry.ts`: new field `summarize` (required for a sensitive tool, forbidden for others); a sensitive tool is refused at registration for a money, refund or security key or permission, a platform scope, free text in its input, or no `summarize`.
- `shared/src/ai.ts`: `NOT_PROPOSABLE_KEY_PREFIXES`, `NOT_PROPOSABLE_PERMISSIONS`.
- `runtime/tool-offer.ts`: a sensitive tool with `summarize` is now offered to the model (hint list only).
- `privacy/data-map.ts`: the erase question of 33C-1 is settled (subject stays `shop`, `personal` is empty).
- Tests: `proposals/rules.test.ts` (31), `service.test.ts` (9), `repo.test.ts` (6), `proposals.guard.test.ts` (10), executor tests (31, five new), registry, access, tool-offer and gateway-model guard tests adapted; `tools/test-tool.ts` has `fakeSensitiveTool`.
- docs/05 section 7.2a, docs/06 row, brief (0A, section 8, items 399 and 400, log).
- One small fix outside this step: `frontend/app/memory-panel.tsx` line 88 used `mr-2` (physical margin), which `rtl.guard.test.ts` refuses (33B-3e, Urdu is right to left). Now `me-2`. The test was failing before this step.

## 2. Tested
In a plain node stand-in (esbuild bundle and a small vitest shim, zod 4 from the sandbox): the four new proposal test files, `executor`, `registry`, `access`, `store`, `tool-offer`, `gateway-model.guard`, `data-map.guard`, `proposals.migration.guard` all pass, and so does every other test file under `modules/ai`, `isolation` and `modules/privacy` except `understanding/extract.test.ts`, which fails only because the shim has no `resolves` matcher (code not touched in this step).

## 3. NOT tested
Real vitest, typecheck, lint, knip, the migrations (35 and 36), any SQL (the SQL strings of `repo.ts` were only checked as text against a fake database), the isolation suite, a real sensitive tool (the real registry is still empty).

## 4. Open
- 33C-3: the tool's own `required_permission` of the APPROVER, re-validation, execute once (`proposal:<id>`), expiry job (until it exists a proposal past its time stays `proposed` and is not counted), API, error codes, realtime.
- 33C-4 and 33C-5: the inbox screens (they must show names by looking the ids up).
- No real sensitive tool exists before 39B, so the service has only run against fakes.
- The `not proposable` lists are my choice (brief item 399 b): owner to confirm, especially `settings.write`.
