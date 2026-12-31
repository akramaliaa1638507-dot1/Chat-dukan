-- Phase 280: CashFlow invoices and receipts, for sales made OUTSIDE ChatDukan orders (an order payment is already booked, phase 276).
-- Numbers have no gaps and no repeats per shop. An invoice is never edited or deleted: it is paid once, or cancelled.
-- Issue = credit_sale; pay = receivable_collected (and a receipt number); cancel = reversal. No tax rules yet (open item).
create table public.cf_number_series (
  shop_id uuid not null references public.shops (id) on delete cascade,
  series text not null check (series in ('invoice', 'receipt')),
  last_number bigint not null default 0,
  primary key (shop_id, series)
);

create table public.cf_invoices (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  number bigint not null check (number >= 1),
  customer_name text not null check (char_length(btrim(customer_name)) between 1 and 80),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  total_minor bigint not null check (total_minor between 1 and 1000000000000),
  issued_at timestamptz not null default now(),
  receipt_number bigint,
  paid_account_id uuid,
  paid_at timestamptz,
  cancelled_at timestamptz,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  constraint cf_invoices_shop_id unique (shop_id, id),
  constraint cf_invoices_number unique (shop_id, number),
  constraint cf_invoices_receipt unique (shop_id, receipt_number),
  constraint cf_invoices_key unique (shop_id, idempotency_key),
  constraint cf_invoices_paid check ((paid_at is null) = (paid_account_id is null) and (paid_at is null) = (receipt_number is null)),
  constraint cf_invoices_account_fk foreign key (shop_id, paid_account_id) references public.cf_accounts (shop_id, id)
);

create table public.cf_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  invoice_id uuid not null,
  position integer not null check (position between 1 and 50),
  description text not null check (char_length(btrim(description)) between 1 and 120),
  quantity integer not null check (quantity between 1 and 100000),
  unit_minor bigint not null check (unit_minor between 1 and 1000000000000),
  constraint cf_invoice_lines_position unique (shop_id, invoice_id, position),
  constraint cf_invoice_lines_fk foreign key (shop_id, invoice_id) references public.cf_invoices (shop_id, id) on delete cascade
);

create function private.cf_next_number(p_shop uuid, p_series text) returns bigint
language sql security definer set search_path = ''
as $$
  insert into public.cf_number_series as s (shop_id, series, last_number) values (p_shop, p_series, 1)
  on conflict (shop_id, series) do update set last_number = s.last_number + 1
  returning last_number
$$;

-- lines: [{"description": text, "quantity": int, "unitMinor": int}]
create function private.cf_issue_invoice(p_shop uuid, p_customer text, p_lines jsonb, p_key text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_total numeric; v_currency text; v_number bigint;
begin
  if not private.cf_may(p_shop, 'cashflow.write') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- One issue per shop at a time, so a double tap cannot take two numbers.
  perform pg_advisory_xact_lock(hashtextextended('cf_invoice:' || p_shop::text, 0));
  select i.id into v_id from public.cf_invoices i where i.shop_id = p_shop and i.idempotency_key = p_key;
  if v_id is not null then
    return v_id;
  end if;
  select sum((l ->> 'quantity')::numeric * (l ->> 'unitMinor')::numeric) into v_total from jsonb_array_elements(p_lines) l;
  if v_total is null or v_total < 1 or v_total > 1000000000000 or jsonb_array_length(p_lines) > 50 then
    raise exception 'bad invoice' using errcode = 'CD182';
  end if;
  select s.default_currency into v_currency from public.shops s where s.id = p_shop;
  v_number := private.cf_next_number(p_shop, 'invoice');
  insert into public.cf_invoices (shop_id, number, customer_name, currency, total_minor, idempotency_key)
    values (p_shop, v_number, btrim(p_customer), v_currency, v_total::bigint, p_key) returning id into v_id;
  insert into public.cf_invoice_lines (shop_id, invoice_id, position, description, quantity, unit_minor)
    select p_shop, v_id, t.n::integer, btrim(t.l ->> 'description'), (t.l ->> 'quantity')::integer, (t.l ->> 'unitMinor')::bigint
      from jsonb_array_elements(p_lines) with ordinality as t(l, n);
  perform private.cf_write(p_shop, v_currency, 'invoice', v_id, 'credit_sale', now(), v_total::bigint, 'receivable', 'income');
  return v_id;
end
$$;

create function private.cf_pay_invoice(p_shop uuid, p_invoice uuid, p_account uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v public.cf_invoices%rowtype; v_place text;
begin
  if not private.cf_may(p_shop, 'cashflow.write') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v from public.cf_invoices i where i.shop_id = p_shop and i.id = p_invoice for update;
  select a.kind into v_place from public.cf_accounts a where a.shop_id = p_shop and a.id = p_account;
  if v.id is null or v_place is null or v.paid_at is not null or v.cancelled_at is not null then
    return false;
  end if;
  update public.cf_invoices set paid_at = now(), paid_account_id = p_account, receipt_number = private.cf_next_number(p_shop, 'receipt') where id = v.id;
  perform private.cf_write(p_shop, v.currency, 'invoice', v.id, 'receivable_collected', now(), v.total_minor, v_place, 'receivable');
  return true;
end
$$;

create function private.cf_cancel_invoice(p_shop uuid, p_invoice uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_found uuid; v_journal uuid;
begin
  if not private.cf_may(p_shop, 'cashflow.approve') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.cf_invoices set cancelled_at = now() where shop_id = p_shop and id = p_invoice and cancelled_at is null returning id into v_found;
  if v_found is null then
    return false;
  end if;
  for v_journal in select j.id from public.cf_journals j where j.shop_id = p_shop and j.source_type = 'invoice' and j.source_id = p_invoice loop
    perform private.cf_reverse_journal(p_shop, v_journal);
  end loop;
  return true;
end
$$;

revoke all on function private.cf_next_number(uuid, text), private.cf_issue_invoice(uuid, text, jsonb, text), private.cf_pay_invoice(uuid, uuid, uuid),
  private.cf_cancel_invoice(uuid, uuid) from public;
grant execute on function private.cf_issue_invoice(uuid, text, jsonb, text), private.cf_pay_invoice(uuid, uuid, uuid), private.cf_cancel_invoice(uuid, uuid) to app_api;

alter table public.cf_number_series enable row level security;
alter table public.cf_invoices enable row level security;
alter table public.cf_invoice_lines enable row level security;
revoke all on public.cf_number_series, public.cf_invoices, public.cf_invoice_lines from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select on public.cf_number_series, public.cf_invoices, public.cf_invoice_lines to app_api;
create policy cf_number_series_api_read on public.cf_number_series for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
create policy cf_invoices_api_read on public.cf_invoices for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
create policy cf_invoice_lines_api_read on public.cf_invoice_lines for select to app_api using (shop_id = private.current_shop_id() and private.cf_may(shop_id, 'cashflow.read'));
