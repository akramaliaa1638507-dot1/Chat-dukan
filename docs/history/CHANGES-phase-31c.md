# Phase 31C: voice note rows in the inbox (web and phone), written, partly run

Last step of phase 31. 31B report: `CHANGES-phase-31b.md`.

## What changed
- `frontend/app/conversations-panel.tsx`, `mobile/src/components/conversations-panel.tsx`: for an audio message the transcript is its own block ("Heard as: ..."), and when there is none a small grey note says so (new key `conversations.transcriptNone`, English and Urdu in `shared/src/i18n/resources`). Other file kinds look as before.
- New test `shared/src/inbox/voice-screens.guard.test.ts`.
- No server change: the API already sends `media.transcript`.

## Known limits
- The screen cannot tell "not made yet" from "could not be made": no column holds that state. The note says both. A real state needs a small migration (a status on `message_media`); not done.
- No screen can be shown to the owner yet: nothing was opened in a browser or on a phone.

## Checked / not run
Guard tests of `shared/src/inbox` and `i18n.test` pass in plain node (stand-ins). NOT run: real vitest, typecheck, lint, the web build, the phone app, a real device.
