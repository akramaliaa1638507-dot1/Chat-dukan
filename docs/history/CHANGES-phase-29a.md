# Phase 29A: evaluation sets with hard cases (written, not run)

First step of phase 29 (split in 29A and 29B, brief item 311). No migration, no route, no screen.

## Changed files
- `backend/src/modules/ai/prompts/evaluation.ts`: `hard`, `oneOf`, `excludes`; a failed hard case fails the run.
- `backend/src/modules/ai/understanding/eval-set.ts`: 18 to 34 cases (Arabic, French, six hard cases).
- `backend/src/modules/ai/reply/eval-set.ts`: 18 to 23 cases (five hard cases).
- New tests: `prompts/evaluation.rules.test.ts`, `prompts/eval-hard.guard.test.ts`.
- Changed tests: `understanding/understanding.guard.test.ts`, `reply/reply.guard.test.ts`.
- Docs: `docs/02` section 58, `docs/06` row 29A, `PROJECT-BRIEF.md` (items 311 to 314).

## Not run
Typecheck, lint, build and the real vitest run. The new tests and the two real sets ran in plain node with a stand-in (see brief item 314).

## After you pull it
Send the active prompts of both tasks to evaluation again (the set hashes changed).
