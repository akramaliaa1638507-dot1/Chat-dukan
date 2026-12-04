# CHANGES-phase-22F-2.md (WhatsApp media, the backend)

Built on the project of phase 22F-1 (full project, one ZIP). Nothing was installed or run under the project's own tools: no network, no database, no vitest, no eslint. Read the "tested" part below.

## 1. What was built
1. `backend/src/modules/media/`: `storage.ts` (Supabase Storage client with the service-role key: create bucket, upload, delete, short signed link), `graph-media.ts` (Meta file address and file download, size limit, Meta hosts only), `rules.ts` (types, limits, path, link time), `repo.ts` (the SQL), `download.ts` (fetch and store one file), `delete-sweep.ts` (delete files marked `pending_delete`), `link.ts` (short link service), `index.ts`.
2. `modules/whatsapp/media-ref.ts` (file ids from the webhook body, kept apart from `payload.ts`) and `handler.ts` (optional `media`: fetch after the message is stored; a temporary failure repeats the event up to 3 times).
3. `routes/message-media.ts`: `POST /v1/shops/:shopId/conversations/:conversationId/messages/:messageId/media-link` (conversations.read). Mounted in `app.ts`, `server.ts` builds the service when the key is set.
4. Worker: `worker.ts` builds the storage, creates the bucket at start, passes the downloader to the WhatsApp handler and the delete job to maintenance. New queue `maintenance.media_delete` (every 10 minutes) in `jobs/catalog.ts` and `jobs/maintenance.ts`.
5. Config: `SUPABASE_SERVICE_ROLE_KEY` in `config.ts` and `.env.example`.
6. Isolation registry: the bucket `customer-media`, the job `maintenance.media_delete`, the new route. The test "no storage bucket exists yet" in `isolation.guard.test.ts` is replaced (22F-1 would have failed CI on it, brief item 232).
7. Tests: `media/*.test.ts` (rules, storage, graph media, downloader, delete sweep, link, text guards), `whatsapp/media-ref.test.ts`, `whatsapp/handler.media.test.ts`.
8. Brief (header, row 22F, items 230 to 235, phase log), docs/02 section 46, docs/06 row. History: the 22F-1 report moved to `docs/history/`.

## 2. What was tested
Not under vitest. Done: a typecheck of the changed files with stub types for the packages that are not installed here (no errors in them), and a small script that ran the storage client, the Graph media client, the downloader and the delete sweep against fake services (all checks passed). The new test files themselves were only typechecked, not run.

## 3. What was NOT tested
The whole CI: vitest, eslint, typecheck with the real packages, knip; `supabase/tests/media_storage.sql`; the real answers of Meta and Supabase Storage (brief item 230); the link route over HTTP.

## 4. Open
- Owner: set `SUPABASE_SERVICE_ROLE_KEY` on the API and the worker (secret, never in git). The worker also needs `SUPABASE_URL`, the secrets keys and `META_GRAPH_VERSION`.
- Items 230 to 235 of the brief: unverified provider facts, decisions to confirm, no malware scan, orphan files after repeated failures, files of a deleted shop.
- The upload does not delete the six old CHANGES files of the project root on GitHub if you still have them there (they are in `docs/history/`).

Next: 22F-3 (screens on web and mobile).
