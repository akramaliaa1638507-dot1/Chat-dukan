-- Phase 32B: the result of image understanding is stored on the file row of the picture. Forward-only. Written without a database:
-- NOT run against a real database yet.
--   message_media.analysis  one JSON object per picture, written ONCE by the worker (the settled result of phase 32A: kind, confidence,
--                           legible, summary, the payment hint fields, the amount in minor units, needs_merchant). Like the transcript it
--                           is personal data: erasure and chat expiry blank it, and nobody but the worker may write it.
-- No new table, no new policy: the row already belongs to one shop (row level security, registry entry `public.message_media`, clientRead
-- false). The API does not read it yet (the screens are step 32C).

alter table public.message_media
  add column analysis jsonb check (analysis is null or (jsonb_typeof(analysis) = 'object' and pg_column_size(analysis) <= 4096));

-- app_worker writes it, app_api does not (the existing grant of transcript, file_state and delete_requested_at to app_api is unchanged).
grant update (analysis) on public.message_media to app_worker;
