# Phase 266: shared prompts, part 1 of 3 (database and evaluation)

The owner was asked to choose A (real evaluation) or B (approval without evaluation) and gave no preference, so A, the recommended and safer one, was taken.

## Built
- Migration 107: staff functions to create, edit, send, approve, activate and retire a shared prompt (engineer, super admin, with MFA; support may read). Each change is logged with a reason.
- No approval without a passed run of that text. Only the worker writes runs.
- Worker task every minute: evaluates one waiting shared prompt under the platform Company AI (platform budget and kill switch).
- SQL test and unit test.

## Needs before a real run
- Model rows with a USD price, a route that lists `company_assistant`, a platform budget, the Company AI agent active, a provider key, the worker running.

## Tested
- The 3 new tests and the other runnable tests with a home-made runner: no new failures.
- Syntax check of the changed TypeScript files.

## NOT tested
- Typecheck, lint, vitest, migration 107, the SQL test, CI. No model was called.

## Open problems
1. No API route or screen yet (267, 268). Models and routes still have no screen (267).
2. A worker crash leaves a run pending; send the version again.
