# Phase 32A: image understanding, the analysis stage (written, partly run)

Phase 32 (image understanding: product photos and payment screenshots) is split by Claude (rule 6, brief item 332):
- 32A (this step): the analysis stage as pure code over the AI gateway. No database, no job, no screen.
- 32B: migration for the stored result, the job `ai.analyze_image` after a picture is stored, the reply rules (acknowledge, hand a payment screenshot to the shop), erasure and registries.
- 32C: screens (the result of a picture in the inbox, web and phone).
Phase 31 reports are archived in `docs/history`.

## What 32A adds (`backend/src/modules/ai/images/`)
- `schema.ts`: answer format `image_analysis_v1` (kind: product photo, payment screenshot, document, other, unreadable; confidence in thousandths; legible; short summary; a `payment` block that is always present, all null when not a payment screenshot).
- `settle.ts`: our own checks after the schema. Cleans text, drops the payment block unless the picture is a legible payment screenshot, reads ONE plain amount into integer minor units (anything ambiguous gives null), forces `needs_merchant` for a payment screenshot, a document, an unreadable or doubtful picture. Never decides a payment, never raises the confidence.
- `analyze.ts`: `analyzeImage` calls `gateway.callPrompt` with kind `image`, task and route `image_understanding`; the caption is untrusted text in one labelled block; `toImageToSend` takes only jpeg, png, webp up to 5 MiB. Never throws; a refusal or failure gives the safe `unreadable` result.
- Tests: `images.test.ts`, `images.guard.test.ts`.

## Before it can run (owner, see item 333)
A platform prompt row for task `image_understanding` (agent kind `customer_chat`, output key `image_analysis_v1`) and a route row `image_understanding` on a model with vision, with a checked price.

## Checked / not run
Plain node with stand-ins: the amount, settle, analyze, caption and picture-type tests and the 5 guard tests pass. One test (the strict validator) cannot run with the stand-in for zod and is NOT checked. NOT run: real vitest, typecheck, lint, knip, any provider call, any real picture.
