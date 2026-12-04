# Phase 31B: transcription job and AI reply to a voice note (written, partly run)

Second step of phase 31 (voice notes). 31A (gateway audio call) report is in `docs/history/CHANGES-phase-31a.md`.

## What it does
1. The WhatsApp handler, after a voice note's file is stored (or can no longer be stored), writes the event `ai.transcribe` (ids only).
2. The new job `ai.transcribe` (an AI job): reads the file from the bucket, calls `gateway.transcribe` on route `voice_transcribe`, stores the transcript in `message_media.transcript`, then writes a second `ai.customer_turn` event.
3. The customer turn answers a voice note from its transcript (never from the marker "[audio]"). A note that cannot be read, or whose transcript is over 1500 characters, gets the fixed text and a hand-over to a person (notification included).

## New files
- `backend/src/modules/ai/voice/` (`events.ts`, `repo.ts`, `handler.ts`, `index.ts`, `handler.test.ts`, `voice.guard.test.ts`)

## Changed files
- `modules/media/storage.ts`, `index.ts` (new interface `MediaReader.download`, separate from `MediaStorage`), `storage.test.ts`
- `modules/ai/pipeline/hook.ts` (`voiceTurnEvent`), `handler.ts` (voice rules, transcript read), `hook.test.ts`, `handler.test.ts`
- `modules/whatsapp/handler.ts` (optional `voice` dependency), `handler.media.test.ts`
- `worker.ts` (registration of the job, `voice` given to the WhatsApp handler)
- `docs/02` section 62, `docs/06` row 31B, `PROJECT-BRIEF.md` (items 327 to 330)

## No migration, no route, no screen.

## Before it works (owner)
Item 325 (audio model row with a checked price, route row `voice_transcribe`) and item 329.

## Checked / not run
Checked in plain node with a stand-in for vitest, zod and pino: the new tests (24 voice, 5 new turn, 1 hook, 2 storage, 6 WhatsApp), the old tests of the same files, and no other test file changed its result. A filtered typecheck of the touched files showed no error of ours. NOT run: the real vitest, the real typecheck, lint, knip, any database, any provider call. See item 330.
