-- Phase 33-2B-1: the run row says which conversation a call belonged to (migration 31). Forward-only. Written without a database: NOT run yet.
-- Why: the gateway limits how many AI calls ONE conversation may cause in an hour (a customer, or a loop, cannot run up the bill of a shop).
-- Still codes and ids only: no prompt text, no answer text (docs/01 section 12).
-- No foreign key on purpose (same reason as the prompt ids in migration 28): a run must outlive the conversation it came from, and erasing a
-- customer deletes the conversation but must not delete the cost record of the shop. The id alone says nothing about the person.
-- Rows older than the window never matter for the limit; the partial index keeps the count cheap.

alter table public.ai_runs add column conversation_id uuid;

create index ai_runs_shop_conversation_created on public.ai_runs (shop_id, conversation_id, created_at desc) where conversation_id is not null;
