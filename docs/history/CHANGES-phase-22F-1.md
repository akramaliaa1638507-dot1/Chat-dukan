# CHANGES-phase-22F-1.md (WhatsApp media, the database side)

Nothing was built, installed or run: no network, no database, no test runner. Everything below is read-through only.

Base: the owner's CI-fixed repository (Chat-dukan-main, all required CI jobs green after the 22E fixes). The first 22F-1 delivery was only 6 files; this one is the FULL project.

## 1. What was built
1. Migration 23 `supabase/migrations/20261120120000_media_storage.sql`: private bucket `customer-media` (no policy, created only if the storage schema exists); a message may get its `media_id` once (worker only, incoming only); `message_media.file_state` gets `deleted` and an order guard (stored, pending_delete, deleted; only the system writes `deleted`); the worker may delete a media row only after its file is gone; `private.list_shops_with_pending_media(after, limit)` (worker only).
2. `supabase/tests/media_storage.sql` (SQL check) and `media_storage.sql` added to `supabase/tests/run-all.sh`.
3. `backend/src/modules/conversations/media-storage.guard.test.ts` (text checks over the migration).
4. Brief: header, row 22F, items 226 to 229, phase log. Docs: docs/01 note, docs/06 row.
5. History: `CHANGES-phase-22E.md` moved to `docs/history/`. Six older reports (19B, 20, 21, 22B, 22C, 22D) were still in the root as copies of the files already in `docs/history/` (checked byte for byte, identical); the root copies are removed. The only report in the root is this one.
6. One small code change in migration 23: `drop constraint if exists message_media_state_time` (safety net only, the name is right).

## 2. What was tested
Nothing ran. By reading against the real repository: the constraint names, the `messages_media_fk` composite key, the RLS policies and grants of migration 17, the original `messages_guard`, `private.current_actor_type()` and the test fixtures (columns and values) all match what migration 23 and its SQL check assume. Existing code that touches `message_media` (`privacy/media-handler.ts`, `chat-retention.ts`) only updates rows to `pending_delete`, which the new guard allows.

## 3. What was NOT tested
Everything that needs a database or packages: the migration itself (the `storage.buckets` insert needs a role that may write there), `supabase/tests/media_storage.sql`, the guard test, typecheck, lint, knip.

## 4. Open
- Item 229 in the brief. The cascade exemption (`pg_trigger_depth() < 2`) is loose: any trigger that deletes a media row skips the "file must be gone first" rule. Deleting a whole shop leaves its files in the bucket (item 227).
- On GitHub, uploading this ZIP does not delete files: remove the six old root reports by hand (CHANGES-phase-19B, 20, 21, 22B, 22C, 22D). Their copies are in `docs/history/`.
- 22F-2 needs `SUPABASE_SERVICE_ROLE_KEY` on the backend and the worker (owner).

Next: 22F-2.
