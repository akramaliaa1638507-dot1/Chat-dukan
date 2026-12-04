# Phase 32C: picture rows in the inbox (web and phone), written, not run

Last step of phase 32. 32B report: `docs/history/CHANGES-phase-32b.md`.

## What changed
- `backend/src/modules/conversations/repo.ts`: the message select also reads `message_media.analysis`; `toPictureHint` keeps only `kind`, `summary`, `needs_merchant` (null for anything unexpected).
- `shared/src/schemas/conversations.ts`: `media.analysis` (nullable) in the message answer.
- `backend/src/test-support/fake-chat.ts`: fake rows carry `analysis: null`.
- `frontend/app/conversations-panel.tsx`, `mobile/src/components/conversations-panel.tsx`: a small block under an image: kind, summary, and a note when the shop must look. A payment screenshot says "Not checked".
- `shared/src/i18n/resources/en.ts`, `ur.ts`: `conversations.pictureHint.*`.
- New tests: `backend/src/modules/conversations/picture-hint.test.ts`, `shared/src/inbox/picture-screens.guard.test.ts`.
- docs/02 section 65, docs/06 row 32C, PROJECT-BRIEF.md (items 339 to 341).

## Not changed
No migration, no new route. The payment hint (amount, reference) is NOT sent to screens.

## Known limits
- No block when there is no analysis ("not made yet" and "no AI on this chat" look the same).
- Urdu texts not read by a native speaker.

## Checked / not run
NOT run: real vitest, typecheck, lint, knip, web build, phone bundle, any device. The new tests were written only.
