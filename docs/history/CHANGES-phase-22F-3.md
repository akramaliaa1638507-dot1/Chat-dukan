# CHANGES-phase-22F-3.md (WhatsApp media, the screens; phase 22F is complete)

Built on the project of phase 22F-2 (full project, one ZIP). Nothing was rendered or run under the project's own tools: no network, no browser, no device, no vitest, no eslint.

## 1. What was built
1. Shared: `mediaLinkSchema` and `MediaLink`, `createMessageMediaLink` (api/endpoints.ts), hook `useMessageMediaLink` (hooks/use-conversations.ts).
2. `frontend/app/message-media.tsx` and `mobile/src/components/message-media.tsx`: Show, Hide, Open for the file of a message. Used by `conversations-panel.tsx` on web and phone (the `Bubble` now gets the shop and the conversation).
3. Texts in English and Urdu: `conversations.mediaView.*`, `errors.media_not_found`, `errors.media_unavailable`.
4. Tests: `shared/src/inbox/media-screens.guard.test.ts` (new), two tests added to `shared/src/inbox/endpoints.test.ts`.
5. Brief (header, row 22F done, corrections in items 234 and 235, items 236 to 239, phase log), docs/02 section 47, docs/06 row. History: the 22F-2 report moved to `docs/history/`.

## 2. What was tested
Not under vitest. Done: a name and syntax check of the new and changed files with stub types (only errors caused by the stubs), and a script that checked every text key of the two new components in English and Urdu (same keys in both languages) and the right to left rule on them.

## 3. What was NOT tested
Rendering on web and phone, vitest, eslint, typecheck with the real packages, knip. Look at it by hand (brief item 238): Show and Hide for photo, voice, video and document, Urdu layout, the message after an erasure, a link that ends after 5 minutes.

## 4. Open
- Items 230 to 239 of the brief: unverified Meta and Supabase facts, decisions to confirm, no virus scan, files of a deleted shop, no in-app audio or video player on the phone (needs a package and a lockfile change), the message does not carry the file state.
- Owner: `SUPABASE_SERVICE_ROLE_KEY` on the API and the worker (see CHANGES-phase-22F-2.md in docs/history).

Next: phase 23 (merchant notifications).
