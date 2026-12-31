-- Phase 278: CashFlow accounts, parties and expenses. An expense posts itself to the ledger:
-- paid at once = expense_paid; not yet paid = bill_received, later bill_paid; cancelled = reversal of what was posted.
create table public.cf_accounts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  kind text not null check (kind in ('cash', 'bank', 'wallet')),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint cf_accounts_shop_id unique (shop_id, id),
  constraint cf_accounts_name unique (shop_id, name)
);

create table public.cf_parties (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  kind text not null default 'supplier' check (kind in ('supplier', 'other')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  constraint cf_parties_shop_id unique (shop_id, id)
);

create table public.cf_expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  party_id uuid,
  category text not null check (category in ('stock', 'rent', 'salary', 'utilities', 'transport', 'marketing', 'tax', 'other')),
  amount_minor bigint not null check (amount_minor between 1 and 1000000000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  spent_at timestamptz not null default now(),
  paid_account_id uuid,
  paid_at timestamptz,
  cancelled_at timestamptz,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  constraint cf_expenses_paid_pair check ((paid_account_id is null) = (paid_at is null)),
  constraint cf_expenses_key unique (shop_id, idempotency_key),
  constraint cf_expenses_party_fk foreign key (shop_id, party_id) references public.cf_parties (shop_id, id),
  constraint cf_expenses_account_fk foreign key (shop_id, paid_account_id) references public.cf_accounts (shop_id, id)
);
create index cf_expenses_by_time on public.cf_expenses (shop_id, spent_at);
create index cf_expenses_unpaid on public.cf_expenses (shop_id) where paid_at is null and cancelled_at is null;

-- Money facts never change. The only moves: an unpaid bill becomes paid once, and anything can be cancelled once.
create function private.cf_expense_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.cancelled_at is not null then
      raise exception 'an expense cannot start cancelled' using errcode = 'CD180';
    end if;
    return new;
  end if;
  if old.cancelled_at is not null
     or (new.shop_id, new.party_id, new.category, new.amount_minor, new.currency, new.spent_at, new.idempotency_key, new.created_at)
        is distinct from (old.shop_id, old.party_id, old.category, old.amount_minor, old.currency, old.spent_at, old.idempotency_key, old.created_at)
     or (old.paid_at is not null and (new.paid_at, new.paid_account_id) is distinct from (old.paid_at, old.paid_account_id)) then
    raise exception 'an expense is not edited: cancel it and record it again' using errcode = 'CD180';
  end if;
  return new;
end
$$;
create trigger cf_expense_guard before insert or update on public.cf_expenses for each row execute function private.cf_expense_guard();

create function private.cf_post_expense() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_place text; v_journal uuid;
begin
  if new.paid_account_id is not null then
    select a.kind into v_place from public.cf_accounts a where a.shop_id = new.shop_id and a.id = new.paid_account_id;
  end if;
  if tg_op = 'INSERT' then
    if new.paid_at is null then
      perform private.cf_write(new.shop_id, new.currency, 'expense', new.id, 'bill_received', new.spent_at, new.amount_minor, 'expense', 'payable');
    else
      perform private.cf_write(new.shop_id, new.currency, 'expense', new.id, 'expense_paid', new.paid_at, new.amount_minor, 'expense', v_place);
    end if;
  elsif old.paid_at is null and new.paid_at is not null and new.cancelled_at is null then
    perform private.cf_write(new.shop_id, new.currency, 'expense', new.id, 'bill_paid', new.paid_at, new.amount_minor, 'payable', v_place);
  elsif old.cancelled_at is null and new.cancelled_at is not null then
    for v_journal in select j.id from public.cf_journals j where j.shop_id = new.shop_id and j.source_type = 'expense' and j.source_id = new.id loop
      perform private.cf_reverse_journal(new.shop_id, v_journal);
    end loop;
  end if;
  return null;
end
$$;
create trigger cf_expense_post after insert or update on public.cf_expenses for each row execute function private.cf_post_expense();
revoke all on function private.cf_expense_guard(), private.cf_post_expense() from public;

alter table public.cf_accounts enable row level security;
alter table public.cf_parties enable row level security;
alter table public.cf_expenses enable row level security;
revoke all on public.cf_accounts, public.cf_parties, public.cf_expenses from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select, insert on public.cf_accounts, public.cf_parties, public.cf_expenses to app_api;
grant update (name, active) on public.cf_accounts to app_api;
grant update (name) on public.cf_parties to app_api;
grant update (paid_account_id, paid_at, cancelled_at) on public.cf_expenses to app_api;

-- Read needs cashflow.read, write needs cashflow.write, both need the product. Cancelling also needs cashflow.approve.
create function private.cf_may(p_shop uuid, p_permission text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_shop = private.current_shop_id() and private.shop_has_product(p_shop, 'cashflow')
    and p_permission = any (coalesce(private.member_permissions(p_shop, private.current_user_id()), '{}'::text[]))
$$;
revoke all on function private.cf_may(uuid, text) from public;
grant execute on function private.cf_may(uuid, text) to app_api;

create policy cf_accounts_api_read on public.cf_accounts for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
create policy cf_accounts_api_insert on public.cf_accounts for insert to app_api with check (private.cf_may(shop_id, 'cashflow.write'));
create policy cf_accounts_api_update on public.cf_accounts for update to app_api using (private.cf_may(shop_id, 'cashflow.write')) with check (private.cf_may(shop_id, 'cashflow.write'));
create policy cf_parties_api_read on public.cf_parties for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
create policy cf_parties_api_insert on public.cf_parties for insert to app_api with check (private.cf_may(shop_id, 'cashflow.write'));
create policy cf_parties_api_update on public.cf_parties for update to app_api using (private.cf_may(shop_id, 'cashflow.write')) with check (private.cf_may(shop_id, 'cashflow.write'));
create policy cf_expenses_api_read on public.cf_expenses for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
create policy cf_expenses_api_insert on public.cf_expenses for insert to app_api with check (private.cf_may(shop_id, 'cashflow.write'));
create policy cf_expenses_api_update on public.cf_expenses for update to app_api
  using (private.cf_may(shop_id, 'cashflow.write'))
  with check (private.cf_may(shop_id, 'cashflow.write') and (cancelled_at is null or private.cf_may(shop_id, 'cashflow.approve')));
