-- Phase 282: the CashFlow API for other systems (POS, accounting). A key belongs to ONE shop; only its SHA-256 is stored.
-- An API request has no signed-in person, so it gets no table rights: only the functions below, which find the shop from the key.
create table public.cf_api_keys (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  can_write boolean not null default false,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index cf_api_keys_by_shop on public.cf_api_keys (shop_id);

alter table public.cf_api_keys enable row level security;
revoke all on public.cf_api_keys from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select, insert on public.cf_api_keys to app_api;
grant update (revoked_at) on public.cf_api_keys to app_api;
create policy cf_api_keys_api_read on public.cf_api_keys for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.approve'));
create policy cf_api_keys_api_insert on public.cf_api_keys for insert to app_api with check (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.approve'));
create policy cf_api_keys_api_update on public.cf_api_keys for update to app_api
  using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.approve'))
  with check (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.approve'));

-- The shop of a live key, or CD183 (unknown or revoked), CD184 (plan without CashFlow, or a read-only key that writes).
create function private.cf_api_shop(p_hash text, p_write boolean) returns uuid
language plpgsql security definer stable set search_path = ''
as $$
declare v_shop uuid; v_write boolean;
begin
  select k.shop_id, k.can_write into v_shop, v_write from public.cf_api_keys k where k.key_hash = p_hash and k.revoked_at is null;
  if v_shop is null then
    raise exception 'unknown key' using errcode = 'CD183';
  end if;
  if not private.shop_has_product(v_shop, 'cashflow') or (p_write and not v_write) then
    raise exception 'key not allowed' using errcode = 'CD184';
  end if;
  return v_shop;
end
$$;

create function private.cf_api_balances(p_hash text) returns table (currency text, account text, balance_minor bigint)
language plpgsql security definer stable set search_path = ''
as $$
declare v_shop uuid := private.cf_api_shop(p_hash, false);
begin
  return query
    select j.currency, e.account,
           (sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end)
             * case when e.account in ('income', 'payable', 'equity') then -1 else 1 end)::bigint
      from public.cf_entries e join public.cf_journals j on j.shop_id = e.shop_id and j.id = e.journal_id
     where e.shop_id = v_shop group by j.currency, e.account order by 1, 2;
end
$$;

-- Newest first. p_before is the `posted_at` of the last row of the page before (a whole timestamp can hold several journals).
create function private.cf_api_transactions(p_hash text, p_before timestamptz) returns table (id uuid, kind text, currency text, amount_minor bigint, occurred_at timestamptz, posted_at timestamptz)
language plpgsql security definer stable set search_path = ''
as $$
declare v_shop uuid := private.cf_api_shop(p_hash, false);
begin
  return query
    select j.id, j.posting_kind, j.currency,
           (select sum(e.amount_minor) from public.cf_entries e where e.shop_id = j.shop_id and e.journal_id = j.id and e.side = 'debit')::bigint,
           j.occurred_at, j.created_at
      from public.cf_journals j
     where j.shop_id = v_shop and (p_before is null or j.created_at <= p_before)
     order by j.created_at desc, j.id limit 100;
end
$$;

-- A retry with the same key and the same facts returns the first expense; different facts are refused.
create function private.cf_api_add_expense(p_hash text, p_category text, p_amount bigint, p_account uuid, p_idem text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_shop uuid := private.cf_api_shop(p_hash, true); v_id uuid; v_category text; v_amount bigint;
begin
  insert into public.cf_expenses (shop_id, category, amount_minor, currency, paid_account_id, paid_at, idempotency_key)
    select v_shop, p_category, p_amount, s.default_currency, p_account, case when p_account is null then null else now() end, 'api:' || p_idem
      from public.shops s where s.id = v_shop
    on conflict on constraint cf_expenses_key do nothing
    returning id into v_id;
  if v_id is not null then
    return v_id;
  end if;
  select x.id, x.category, x.amount_minor into v_id, v_category, v_amount from public.cf_expenses x where x.shop_id = v_shop and x.idempotency_key = 'api:' || p_idem;
  if v_category is distinct from p_category or v_amount is distinct from p_amount then
    raise exception 'this key was used for another expense' using errcode = 'CD182';
  end if;
  return v_id;
end
$$;

revoke all on function private.cf_api_shop(text, boolean), private.cf_api_balances(text), private.cf_api_transactions(text, timestamptz),
  private.cf_api_add_expense(text, text, bigint, uuid, text) from public;
grant execute on function private.cf_api_balances(text), private.cf_api_transactions(text, timestamptz), private.cf_api_add_expense(text, text, bigint, uuid, text) to app_api;
