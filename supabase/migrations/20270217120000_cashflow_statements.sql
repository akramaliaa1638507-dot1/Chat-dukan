-- Phase 281: bank and wallet statement lines, and the match a PERSON confirms between a line and a ledger journal.
-- The same file imported twice adds nothing. A journal is matched at most once per account. Lines are never edited or deleted.
create table public.cf_statement_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  account_id uuid not null,
  line_date date not null,
  amount_minor bigint not null check (amount_minor <> 0 and abs(amount_minor) <= 1000000000000000),
  reference text not null default '' check (char_length(reference) <= 60),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 120),
  matched_journal_id uuid,
  matched_at timestamptz,
  created_at timestamptz not null default now(),
  constraint cf_statement_lines_once unique (shop_id, account_id, dedupe_key),
  constraint cf_statement_lines_journal unique (shop_id, account_id, matched_journal_id),
  constraint cf_statement_lines_match check ((matched_journal_id is null) = (matched_at is null)),
  constraint cf_statement_lines_account_fk foreign key (shop_id, account_id) references public.cf_accounts (shop_id, id),
  constraint cf_statement_lines_journal_fk foreign key (shop_id, matched_journal_id) references public.cf_journals (shop_id, id)
);
create index cf_statement_lines_by_date on public.cf_statement_lines (shop_id, account_id, line_date);

-- A match must move the same amount, the same way, in this kind of account and in the shop's currency.
create function private.cf_statement_match_guard() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.matched_journal_id is not null and (select coalesce(sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end), 0)
       from public.cf_entries e
       join public.cf_journals j on j.shop_id = e.shop_id and j.id = e.journal_id
       join public.cf_accounts a on a.shop_id = new.shop_id and a.id = new.account_id and a.kind = e.account
       join public.shops s on s.id = new.shop_id and s.default_currency = j.currency
      where e.shop_id = new.shop_id and e.journal_id = new.matched_journal_id) <> new.amount_minor then
    raise exception 'the amounts do not match' using errcode = 'CD182';
  end if;
  return new;
end
$$;
revoke all on function private.cf_statement_match_guard() from public;
create trigger cf_statement_match_guard before insert or update on public.cf_statement_lines for each row execute function private.cf_statement_match_guard();

alter table public.cf_statement_lines enable row level security;
revoke all on public.cf_statement_lines from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select, insert on public.cf_statement_lines to app_api;
grant update (matched_journal_id, matched_at) on public.cf_statement_lines to app_api;
create policy cf_statement_lines_api_read on public.cf_statement_lines for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
create policy cf_statement_lines_api_insert on public.cf_statement_lines for insert to app_api with check (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.write'));
create policy cf_statement_lines_api_update on public.cf_statement_lines for update to app_api
  using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.write'))
  with check (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.write'));
