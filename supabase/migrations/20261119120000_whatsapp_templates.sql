-- Phase 22D: WhatsApp message templates. A template is a message text Meta approved in advance; it is the only thing a shop may send to a
-- customer once the 24 hour window since the customer's last message is closed.
--
-- 1. public.whatsapp_templates: one row per template per connected number. The row mirrors what Meta knows (name, language, category,
--    body, approval status). Meta decides the status; the worker or a sync writes it. No secrets here.
-- 2. public.messages gets two nullable columns, template_id and template_params, for a message sent from a template. The message keeps the
--    RENDERED text in `text` (what the customer sees); the parameters are kept so the worker can build Meta's call. Both are immutable
--    after insert (the column grant of migration 17 does not include them). Erasing a customer deletes the message rows, so they go too.

create table public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  integration_account_id uuid not null,
  name text not null check (name ~ '^[a-z0-9_]{1,100}$'),
  language_code text not null check (language_code ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  category text not null check (category in ('utility', 'marketing', 'authentication')),
  -- Text with {{1}}, {{2}} placeholders, as sent to Meta.
  body text not null check (char_length(body) between 1 and 1024),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paused', 'disabled')),
  rejected_reason text check (rejected_reason is null or char_length(rejected_reason) <= 200),
  -- Meta's id of the template.
  external_id text check (external_id is null or char_length(external_id) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_templates_shop_id_id_key unique (shop_id, id),
  constraint whatsapp_templates_key unique (shop_id, integration_account_id, name, language_code),
  constraint whatsapp_templates_account_fk foreign key (shop_id, integration_account_id)
    references public.integration_accounts (shop_id, id) on delete cascade
);
create index whatsapp_templates_by_shop on public.whatsapp_templates (shop_id, created_at desc);

create trigger whatsapp_templates_updated_at before update on public.whatsapp_templates
  for each row execute function private.set_updated_at();

alter table public.whatsapp_templates enable row level security;

-- No DELETE for backend roles (a rejected or paused template stays as a record; deleting a shop cascades).
revoke all on public.whatsapp_templates from public, anon, authenticated, app_api, app_worker;
grant select, insert, update on public.whatsapp_templates to app_api;
grant select on public.whatsapp_templates to app_worker;

create policy whatsapp_templates_api_all on public.whatsapp_templates for all to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
create policy whatsapp_templates_worker_read on public.whatsapp_templates for select to app_worker
  using (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- messages: sent from a template
alter table public.messages
  add column template_id uuid,
  add column template_params jsonb,
  add constraint messages_template_pair check ((template_id is null) = (template_params is null)),
  add constraint messages_template_params_shape check (template_params is null or (jsonb_typeof(template_params) = 'array' and jsonb_array_length(template_params) <= 10)),
  add constraint messages_template_fk foreign key (shop_id, template_id) references public.whatsapp_templates (shop_id, id);
