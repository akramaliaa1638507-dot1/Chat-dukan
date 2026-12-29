# Phase 267: shared prompts, part 2 of 3 (admin routes, models and routes)

## Built
- Migration 108: staff read and save AI models (with price) and AI routes; every save is logged with a reason. No provider key is stored.
- `/v1/admin/ai-setup`: models (read, save), routes (save), shared prompts (list, open, create, edit, send, take back, approve, activate, retire).
- Engineer and super admin (with MFA) may change; reading is also open to support (finance: models and routes only).
- A prompt can only be written for a task that has an evaluation set; its answer format comes from the code.
- SQL test and unit test. No screen yet (268).

## Tested
- The 3 new tests and the other runnable tests with a home-made runner: no new failures.
- Syntax check of the changed files; a partial type check of server and shared code showed only errors caused by the stand-ins.

## NOT tested
- Typecheck, lint, vitest, migration 108, the SQL test, CI. No model was called.

## Open problems
1. No screen (268).
2. A route used to evaluate a prompt must list `company_assistant` in its allowed kinds.
3. A price is typed by hand in millionths of the currency; a wrong number gives wrong cost and budget figures.
