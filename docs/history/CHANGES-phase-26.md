# Phase 26: intent and entity extraction, multilingual normalization

Written without a runner, CI or database. Nothing was built or run. No real provider was called. One delivery, backend only (no steps).

## 1. What was built
- `backend/src/modules/ai/understanding/normalize.ts`: pure normalization of Urdu script, Roman Urdu and mixed text (Unicode, invisible characters, Arabic letter forms, digits, punctuation, stretched letters, spaces, length cut) and a script hint.
- `schema.ts`: answer format `extraction_v1` (14 intents, confidence in thousandths, advisory language, items in the customer's words, address fragments, `needs_clarification`), strict Zod validator and strict provider schema, and the safe `unclear` result.
- `prompt-input.ts`: the message for the model. Customer text is untrusted: wrapped, angle brackets replaced, optional shop glossary block (50 lines at most).
- `extract.ts`: `extractIntent` through `callPrompt` only (no system text from the caller), checks of our own after the schema, safe fallback, never throws, no call for an empty message.
- `eval-set.ts`: first evaluation set `intent_extraction_v1` (18 synthetic cases, Roman Urdu, Urdu script, English, mixed, threshold 900). Registered in `prompts/eval-sets.ts`.
- Tests: `normalize.test.ts`, `extract.test.ts`, `understanding.guard.test.ts`.
- Docs: `docs/02` section 50, `docs/06` row, brief items 281 to 283. The report of phase 33 moved to `docs/history/CHANGES-phase-33.md`.

## 2. What was checked
- Syntax of every new and changed TypeScript file (transpile, no errors).
- The pure files (`normalize.ts`, `prompt-input.ts`) were run in plain node against the assertions of the tests (digits, letters, invisible characters, stretched letters, stability, cut, script, block wrapping, glossary limit): all passed. One expectation in my own script test was wrong and was corrected.

## 3. What was NOT checked
- vitest, typecheck, lint, prettier, build. Nothing that imports zod was run (`schema.ts`, `extract.ts`, the tests of the answer format and of `extractIntent`).
- Possible import cycle through `prompts/eval-sets.ts` (brief item 282).
- The provider schema uses `["integer","null"]` type lists; Gemini may refuse them (item 255).

## 4. Problems still open
- Nothing from the scope of phase 26 is missing.
- Nothing calls `extractIntent` yet: the reply pipeline (28) and the agent runtime (33A) do not exist.
- Owner tasks: the `intent_extraction` route row, the first shared prompt of the task, how shared prompts get evaluated (item 270), model and price rows (item 258).
- Paused by the owner: 33-2 and 33-3 (item 280).
