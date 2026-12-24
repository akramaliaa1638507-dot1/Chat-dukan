-- Phase 28B-3b: a new notification kind, `handover` (the AI gave a conversation to a person of the shop). docs/02 section 57.
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- What this changes: only the list of allowed kinds on public.notifications. Same table, same row security, same grants, same unique key
-- (shop_id, dedupe_key). A notification still holds ids and a kind only, never a customer's words or name.
-- The constraint was created inline in migration 20261120130000, so Postgres named it `notifications_kind_check`.

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications
  add constraint notifications_kind_check check (kind in ('message_received', 'message_failed', 'template_status', 'handover'));
