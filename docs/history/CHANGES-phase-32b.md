# Phase 32B: image analysis job, reply rules, storage (written, partly run)

Second of three steps of phase 32 (brief item 332). 32A report: `docs/history/CHANGES-phase-32a.md`.

## What it does
1. The WhatsApp handler writes the event `ai.analyze_image` (ids only) once an incoming picture is stored, or can no longer be stored.
2. The new job `ai.analyze_image` (an AI job): reads the file from the bucket, calls `analyzeImage` (32A), stores the settled result in the new column `message_media.analysis`, then writes a second `ai.customer_turn` event.
3. The customer turn waits for the analysis. A payment screenshot, a document, an unreadable or doubtful picture gets the fixed text and a hand-over to the shop (reasons `image_payment`, `image_needs_shop`, `image_unreadable`), with no model call; the AI never judges a payment. A clear product photo is answered by the normal turn, with the caption and `[photo: <summary>]` as the customer's text.
4. Erasure, chat expiry and the data map blank and list the new column.

## New files
- `supabase/migrations/20261122130000_image_analysis.sql`, `supabase/tests/image_analysis.sql` (registered in `run-all.sh`)
- `backend/src/modules/ai/images/`: `events.ts`, `repo.ts`, `job.ts`, `job.test.ts`

## Changed files
- `images/index.ts`, `images/settle.ts` (`parseStoredImage`), `images/images.test.ts`, `images/images.guard.test.ts`
- `pipeline/hook.ts` (`imageTurnEvent`), `pipeline/handler.ts` (picture rules, analysis read), `hook.test.ts`, `handler.test.ts`
- `whatsapp/handler.ts` (optional `image` dependency), `handler.media.test.ts`
- `worker.ts` (job registration, `image` given to the WhatsApp handler)
- `privacy/media-handler.ts`, `chat-retention.ts`, `data-map.ts`, `chat-privacy.test.ts` (the column is blanked, exported, listed)
- `ai/voice/repo.ts` and its guard test (a fix of 31B, see below)
- `docs/01`, `docs/02` section 64, `docs/06`, `PROJECT-BRIEF.md` (items 335 to 338)

## A fix of 31B found on the way
The transcript was written with `where transcript is null`, so a person erased in the meantime could keep a transcript. It now also requires `file_state = 'stored'`, like the new analysis write.

## Behaviour change to know
Before, a picture with a caption was answered on the text `[image] caption`. Now the first turn event waits for the analysis; a picture with no analysis event (no builder, or a conversation not on AI) is not answered by the AI.

## Before it works (owner)
Brief item 333 (prompt row and vision route row for `image_understanding`), and the migration applied.

## Checked / not run
Plain node with stand-ins: the new job, turn, hook, WhatsApp, privacy and guard tests pass, and no other test file got worse. One test (strict validator) cannot run with the stand-in for zod. NOT run: real vitest, typecheck, lint, knip, the SQL file, any database, any provider call, any real picture.
