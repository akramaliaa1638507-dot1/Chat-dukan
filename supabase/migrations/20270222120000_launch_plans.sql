-- Phase 294: the first paid plans (owner, 2027-01-01: "make them, I will change them later").
-- Limits are a starting guess, not measured against AI or message costs. Prices are shown from shared/src/billing/prices.ts.
-- A plan the staff have already made under one of these codes is left as it is.
insert into public.plans (code, name, limits, trial_days, active) values
  ('starter', 'Starter', '{"ai_message": 500, "voice_minute": 30, "image_analysis": 30, "template_message": 100, "sms": 0, "assistant_run": 50}', 0, true),
  ('business', 'Business', '{"ai_message": 2000, "voice_minute": 120, "image_analysis": 150, "template_message": 500, "sms": 50, "assistant_run": 200}', 0, true),
  ('professional', 'Professional', '{"ai_message": 6000, "voice_minute": 400, "image_analysis": 500, "template_message": 2000, "sms": 200, "assistant_run": 600}', 0, true)
on conflict (code) do nothing;
update public.plans set active = true where code = 'cashflow_only';
