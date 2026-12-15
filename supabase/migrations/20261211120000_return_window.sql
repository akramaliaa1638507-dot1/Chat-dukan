-- Phase 113 (old name 38 part 4), migration 48: the RETURN WINDOW of a shop. Forward-only. Written without a database: NOT run.
-- The number of days after an order was completed during which a customer may ask to return goods (`returnWindowOpen` of shared/src/returns/states.ts).
-- 0 means the shop takes no returns. The default of 7 days is a proposal (brief item 431, question 1). The settings screen and the settings route do not
-- know this column yet: until a later step the shop owner cannot change it from the app, the default applies. The column is changed only by a human
-- (the existing trigger `shop_settings_human_only`) and read by the backend roles through the existing policies.
alter table public.shop_settings
  add column return_window_days smallint not null default 7 check (return_window_days between 0 and 90);
grant update (return_window_days) on public.shop_settings to app_api;
