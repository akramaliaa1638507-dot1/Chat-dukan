-- Phase 228, migration 86: the free trial (owner's choice "a"). The numbers are a first proposal and are data: change them any time.
-- A shop without a subscription uses this plan for trial_days from the day it was created. Forward-only. NOT run yet.
insert into public.plans (code, name, limits, trial_days) values
  ('trial', 'Free trial', '{"ai_message": 200, "voice_minute": 30, "image_analysis": 30, "template_message": 50, "sms": 20, "assistant_run": 50}', 14)
on conflict (code) do nothing;
grant select (created_at) on public.shops to app_worker;
