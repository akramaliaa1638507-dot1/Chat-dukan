-- Phase 25B: the run row says which prompt versions answered (migration 28). Forward-only. Written without a database: NOT run against a real database yet.
-- Three columns and one more status. Still codes and ids only: no prompt text, no answer text (docs/01 section 12).
--   shared_prompt_id  the shared (platform) prompt version used, null for a call that carried its own system text or found none
--   shop_prompt_id    the shop's own prompt version used, if the shop has one
--   is_repair         true for the one repair attempt after an answer that failed validation
-- No foreign key on the two ids: shared rows are invisible to the backend roles, and a run must outlive a refused lookup. A shop's own
-- prompt rows and runs both go with the shop (cascade), so nothing dangles for a shop.
-- Status `no_prompt`: the gateway refused the call because no active shared prompt exists, the lookup failed, or a prompt names another answer format.

alter table public.ai_runs
  add column shared_prompt_id uuid,
  add column shop_prompt_id uuid,
  add column is_repair boolean not null default false;

alter table public.ai_runs drop constraint ai_runs_status_check;
alter table public.ai_runs add constraint ai_runs_status_check
  check (status in ('ok', 'blocked', 'over_budget', 'scope_denied', 'no_route', 'no_prompt', 'provider_failed', 'bad_output'));
