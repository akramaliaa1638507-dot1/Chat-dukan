-- Phase 4B, migration 2: reference tables (countries, languages, currencies, permissions).
-- Seed values come from shared/src/registry and shared/src/permissions.ts. A test
-- (backend/src/db/seed-sync.test.ts) fails if they drift apart.
-- Reviewed by reading only: NOT run against a real database yet.

create table public.currencies (
  code char(3) primary key check (code ~ '^[A-Z]{3}$'),
  minor_unit smallint not null check (minor_unit in (0, 2, 3)),
  name text not null
);

create table public.languages (
  code text primary key,
  name text not null,
  native_name text not null,
  direction text not null check (direction in ('ltr', 'rtl')),
  ui_status text not null check (ui_status in ('complete', 'none')),
  ai_support_level text not null check (ai_support_level in ('tested', 'best_effort', 'none'))
);

create table public.countries (
  code char(2) primary key check (code ~ '^[A-Z]{2}$'),
  name text not null,
  native_name text not null,
  calling_code text not null check (calling_code ~ '^[0-9]{1,4}$'),
  default_currency char(3) not null references public.currencies (code),
  default_language text not null references public.languages (code),
  -- NOT used by the API yet: the server setting ENABLED_COUNTRIES decides which countries are live.
  -- This column replaces it in a later phase (feature flags, phase 54). Until then it stays 'design_only'.
  status text not null default 'design_only' check (status in ('design_only', 'enabled')),
  config jsonb not null default '{}'::jsonb
);

create table public.permissions (
  key text primary key check (key ~ '^[a-z]+\.[a-z]+$'),
  description text not null
);

insert into public.currencies (code, minor_unit, name) values
  ('PKR', 2, 'Pakistani rupee'),
  ('INR', 2, 'Indian rupee'),
  ('SAR', 2, 'Saudi riyal'),
  ('AED', 2, 'UAE dirham'),
  ('GBP', 2, 'Pound sterling'),
  ('USD', 2, 'US dollar'),
  ('EUR', 2, 'Euro'),
  ('CNY', 2, 'Chinese yuan'),
  ('RUB', 2, 'Russian ruble'),
  ('AFN', 2, 'Afghan afghani');

insert into public.languages (code, name, native_name, direction, ui_status, ai_support_level) values
  ('en', 'English', 'English', 'ltr', 'complete', 'best_effort'),
  ('ur', 'Urdu', 'اردو', 'rtl', 'complete', 'best_effort'),
  ('ur-Latn', 'Roman Urdu', 'Roman Urdu', 'ltr', 'none', 'best_effort'),
  ('hi', 'Hindi', 'हिन्दी', 'ltr', 'none', 'best_effort'),
  ('ar', 'Arabic', 'العربية', 'rtl', 'none', 'best_effort'),
  ('fr', 'French', 'Français', 'ltr', 'none', 'best_effort'),
  ('zh-Hans', 'Chinese (Simplified)', '简体中文', 'ltr', 'none', 'best_effort'),
  ('ru', 'Russian', 'Русский', 'ltr', 'none', 'best_effort'),
  ('ps', 'Pashto', 'پښتو', 'rtl', 'none', 'best_effort'),
  ('prs', 'Dari', 'دری', 'rtl', 'none', 'best_effort');

insert into public.countries (code, name, native_name, calling_code, default_currency, default_language) values
  ('PK', 'Pakistan', 'پاکستان', '92', 'PKR', 'ur'),
  ('IN', 'India', 'भारत', '91', 'INR', 'hi'),
  ('SA', 'Saudi Arabia', 'المملكة العربية السعودية', '966', 'SAR', 'ar'),
  ('AE', 'United Arab Emirates', 'الإمارات العربية المتحدة', '971', 'AED', 'ar'),
  ('GB', 'United Kingdom', 'United Kingdom', '44', 'GBP', 'en'),
  ('US', 'United States', 'United States', '1', 'USD', 'en'),
  ('FR', 'France', 'France', '33', 'EUR', 'fr'),
  ('CN', 'China', '中国', '86', 'CNY', 'zh-Hans'),
  ('RU', 'Russia', 'Россия', '7', 'RUB', 'ru'),
  ('AF', 'Afghanistan', 'افغانستان', '93', 'AFN', 'ps');

insert into public.permissions (key, description) values
  ('shop.read', 'See the shop and its basic details'),
  ('settings.write', 'Change shop settings'),
  ('members.manage', 'Invite, change and remove team members'),
  ('roles.manage', 'Create and edit custom roles'),
  ('catalog.read', 'See products'),
  ('catalog.write', 'Create and edit products'),
  ('inventory.read', 'See stock levels'),
  ('inventory.adjust', 'Change stock levels'),
  ('conversations.read', 'See customer conversations'),
  ('messages.send', 'Send messages to customers'),
  ('conversations.assign', 'Assign conversations to team members'),
  ('orders.read', 'See orders'),
  ('orders.create', 'Create orders'),
  ('orders.approve', 'Approve orders'),
  ('orders.cancel', 'Cancel orders'),
  ('payments.read', 'See payments'),
  ('payments.review', 'Review and confirm payments'),
  ('refunds.approve', 'Approve refunds and returns'),
  ('delivery.read', 'See deliveries'),
  ('delivery.update', 'Update delivery status'),
  ('delivery.assign', 'Assign deliveries to riders or couriers'),
  ('integrations.manage', 'Connect and disconnect channels and services'),
  ('ai.manage', 'Change AI settings and instructions'),
  ('billing.read', 'See plan, usage and invoices'),
  ('billing.manage', 'Change plan and payment method'),
  ('privacy.manage', 'Manage consent, retention, export and deletion'),
  ('audit.read', 'See the audit log');

-- Reference data is readable by every signed-in client and by the backend roles. Nobody writes it from the API.
alter table public.currencies enable row level security;
alter table public.languages enable row level security;
alter table public.countries enable row level security;
alter table public.permissions enable row level security;

revoke all on public.currencies, public.languages, public.countries, public.permissions from public, anon, authenticated, app_api, app_worker;
grant select on public.currencies, public.languages, public.countries, public.permissions to authenticated, app_api, app_worker;

create policy currencies_read on public.currencies for select to authenticated, app_api, app_worker using (true);
create policy languages_read on public.languages for select to authenticated, app_api, app_worker using (true);
create policy countries_read on public.countries for select to authenticated, app_api, app_worker using (true);
create policy permissions_read on public.permissions for select to authenticated, app_api, app_worker using (true);
