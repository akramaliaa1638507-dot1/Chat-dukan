-- Phase 275, migration 111: the CashFlow ledger (brief 8B.3). Double entry, append only, one posting per source and kind.
-- A record of the merchant's money, NOT an account that holds money. No personal data. Written only by the two functions below.
create table public.cf_journals (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  source_type text not null check (source_type ~ '^[a-z][a-z_]{1,31}$'),
  source_id uuid not null,
  posting_kind text not null check (posting_kind in ('payment_received', 'credit_sale', 'receivable_collected', 'refund_paid', 'expense_paid',
    'bill_received', 'bill_paid', 'provider_fee', 'money_moved', 'reversal')),
  reverses_journal_id uuid,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint cf_journals_shop_id unique (shop_id, id),
  constraint cf_journals_once unique (shop_id, source_type, source_id, posting_kind),
  constraint cf_journals_reversal_pair check ((posting_kind = 'reversal') = (reverses_journal_id is not null)),
  constraint cf_journals_reverses_fk foreign key (shop_id, reverses_journal_id) references public.cf_journals (shop_id, id) on delete cascade
);
create index cf_journals_by_time on public.cf_journals (shop_id, occurred_at);

create table public.cf_entries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  journal_id uuid not null,
  account text not null check (account in ('cash', 'bank', 'wallet', 'receivable', 'payable', 'income', 'expense', 'fees', 'refunds', 'equity')),
  side text not null check (side in ('debit', 'credit')),
  amount_minor bigint not null check (amount_minor between 1 and 1000000000000000),
  constraint cf_entries_journal_fk foreign key (shop_id, journal_id) references public.cf_journals (shop_id, id) on delete cascade
);
create index cf_entries_by_journal on public.cf_entries (shop_id, journal_id);
create index cf_entries_by_account on public.cf_entries (shop_id, account);

-- ---------------------------------------------------------------- guards: append only, always balanced
create function private.cf_append_only() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'the ledger is append only: post a reversal' using errcode = 'CD180';
end
$$;
create trigger cf_journals_no_update before update on public.cf_journals for each row execute function private.cf_append_only();
create trigger cf_journals_no_truncate before truncate on public.cf_journals for each statement execute function private.cf_append_only();
create trigger cf_entries_no_update before update on public.cf_entries for each row execute function private.cf_append_only();
create trigger cf_entries_no_truncate before truncate on public.cf_entries for each statement execute function private.cf_append_only();

create function private.cf_journals_stamp() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.created_at := transaction_timestamp();
  return new;
end
$$;
create trigger cf_journals_stamp before insert on public.cf_journals for each row execute function private.cf_journals_stamp();

-- Lines are added only in the transaction that creates the journal, so an old journal can never grow.
create function private.cf_entries_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.cf_journals j where j.shop_id = new.shop_id and j.id = new.journal_id and j.created_at = transaction_timestamp()) then
    raise exception 'a posted journal takes no new lines' using errcode = 'CD180';
  end if;
  return new;
end
$$;
create trigger cf_entries_guard before insert on public.cf_entries for each row execute function private.cf_entries_guard();

create function private.cf_balance_check() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_lines integer; v_diff numeric;
begin
  select count(*), coalesce(sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end), 0) into v_lines, v_diff
    from public.cf_entries e where e.shop_id = new.shop_id and e.journal_id = new.id;
  if v_lines < 2 or v_diff <> 0 then
    raise exception 'unbalanced journal' using errcode = 'CD181';
  end if;
  return null;
end
$$;
create constraint trigger cf_journals_balanced after insert on public.cf_journals deferrable initially deferred
  for each row execute function private.cf_balance_check();

-- ---------------------------------------------------------------- the only way in
create function private.cf_post_journal(p_shop uuid, p_currency text, p_source_type text, p_source_id uuid, p_kind text, p_occurred_at timestamptz, p_lines jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_currency text; v_given text; v_stored text;
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD182';
  end if;
  if p_kind = 'reversal' or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'bad journal' using errcode = 'CD182';
  end if;
  if (select count(*) < 2 or coalesce(sum(case l ->> 'side' when 'debit' then (l ->> 'amountMinor')::numeric when 'credit' then -(l ->> 'amountMinor')::numeric end), 1) <> 0
             or bool_or((l ->> 'amountMinor') is null or (l ->> 'amountMinor') !~ '^[1-9][0-9]{0,15}$' or coalesce(l ->> 'side', '') not in ('debit', 'credit'))
        from jsonb_array_elements(p_lines) l) then
    raise exception 'unbalanced journal' using errcode = 'CD181';
  end if;
  insert into public.cf_journals (shop_id, currency, source_type, source_id, posting_kind, occurred_at)
    values (p_shop, p_currency, p_source_type, p_source_id, p_kind, p_occurred_at)
    on conflict on constraint cf_journals_once do nothing
    returning id into v_id;
  if v_id is not null then
    insert into public.cf_entries (shop_id, journal_id, account, side, amount_minor)
      select p_shop, v_id, l ->> 'account', l ->> 'side', (l ->> 'amountMinor')::bigint from jsonb_array_elements(p_lines) l;
    return v_id;
  end if;
  -- A retry: the same journal is returned, a different one under the same key is refused.
  select j.id, j.currency into v_id, v_currency from public.cf_journals j
    where j.shop_id = p_shop and j.source_type = p_source_type and j.source_id = p_source_id and j.posting_kind = p_kind;
  select string_agg(concat_ws(':', l ->> 'side', l ->> 'account', l ->> 'amountMinor'), ',' order by concat_ws(':', l ->> 'side', l ->> 'account', l ->> 'amountMinor'))
    into v_given from jsonb_array_elements(p_lines) l;
  select string_agg(concat_ws(':', e.side, e.account, e.amount_minor), ',' order by concat_ws(':', e.side, e.account, e.amount_minor))
    into v_stored from public.cf_entries e where e.shop_id = p_shop and e.journal_id = v_id;
  if v_currency is distinct from p_currency or v_given is distinct from v_stored then
    raise exception 'this source was posted differently' using errcode = 'CD182';
  end if;
  return v_id;
end
$$;

create function private.cf_reverse_journal(p_shop uuid, p_journal uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_old public.cf_journals%rowtype; v_id uuid;
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD182';
  end if;
  select * into v_old from public.cf_journals j where j.shop_id = p_shop and j.id = p_journal;
  if not found or v_old.posting_kind = 'reversal' then
    raise exception 'nothing to reverse' using errcode = 'CD182';
  end if;
  insert into public.cf_journals (shop_id, currency, source_type, source_id, posting_kind, reverses_journal_id, occurred_at)
    values (p_shop, v_old.currency, 'journal', p_journal, 'reversal', p_journal, now())
    on conflict on constraint cf_journals_once do nothing
    returning id into v_id;
  if v_id is null then
    select j.id into v_id from public.cf_journals j where j.shop_id = p_shop and j.source_type = 'journal' and j.source_id = p_journal and j.posting_kind = 'reversal';
    return v_id;
  end if;
  insert into public.cf_entries (shop_id, journal_id, account, side, amount_minor)
    select p_shop, v_id, e.account, case e.side when 'debit' then 'credit' else 'debit' end, e.amount_minor
      from public.cf_entries e where e.shop_id = p_shop and e.journal_id = p_journal;
  return v_id;
end
$$;

-- ---------------------------------------------------------------- rights and row security
revoke all on function private.cf_append_only(), private.cf_journals_stamp(), private.cf_entries_guard(), private.cf_balance_check(),
  private.cf_post_journal(uuid, text, text, uuid, text, timestamptz, jsonb), private.cf_reverse_journal(uuid, uuid) from public;
grant execute on function private.cf_post_journal(uuid, text, text, uuid, text, timestamptz, jsonb), private.cf_reverse_journal(uuid, uuid) to app_worker;

alter table public.cf_journals enable row level security;
alter table public.cf_entries enable row level security;
revoke all on public.cf_journals, public.cf_entries from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select on public.cf_journals, public.cf_entries to app_api, app_worker;

create policy cf_journals_api_read on public.cf_journals for select to app_api
  using (shop_id = private.current_shop_id() and 'payments.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy cf_journals_worker_read on public.cf_journals for select to app_worker using (shop_id = private.current_shop_id());
create policy cf_entries_api_read on public.cf_entries for select to app_api
  using (shop_id = private.current_shop_id() and 'payments.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy cf_entries_worker_read on public.cf_entries for select to app_worker using (shop_id = private.current_shop_id());
