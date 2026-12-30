-- Phase 276, migration 112: confirmed payments and completed refunds post themselves to the CashFlow ledger.
-- Done in the database, in the same transaction as the status change, so no code path can miss one and no worker is needed.
-- COD counts when the cash is confirmed as received. Place: cod = cash, gateway_link = bank, manual_wallet = wallet.

-- Internal writer. No role may call it; only the two trigger functions below (and this migration) use it.
create function private.cf_write(p_shop uuid, p_currency text, p_source_type text, p_source_id uuid, p_kind text, p_at timestamptz, p_amount bigint, p_debit text, p_credit text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  insert into public.cf_journals (shop_id, currency, source_type, source_id, posting_kind, occurred_at)
    values (p_shop, p_currency, p_source_type, p_source_id, p_kind, p_at)
    on conflict on constraint cf_journals_once do nothing
    returning id into v_id;
  if v_id is null then
    return;
  end if;
  insert into public.cf_entries (shop_id, journal_id, account, side, amount_minor)
    values (p_shop, v_id, p_debit, 'debit', p_amount), (p_shop, v_id, p_credit, 'credit', p_amount);
end
$$;

create function private.cf_place(p_method text) returns text
language sql immutable set search_path = ''
as $$ select case p_method when 'cod' then 'cash' when 'gateway_link' then 'bank' else 'wallet' end $$;

create function private.cf_post_payment() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status is distinct from 'confirmed') then
    perform private.cf_write(new.shop_id, new.currency, 'payment', new.id, 'payment_received', coalesce(new.confirmed_at, now()),
      new.amount_minor, private.cf_place(new.method_key), 'income');
  end if;
  return null;
end
$$;

create function private.cf_post_refund() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'completed' and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    perform private.cf_write(new.shop_id, new.currency, 'refund', new.id, 'refund_paid', coalesce(new.completed_at, now()), new.amount_minor, 'refunds',
      (select private.cf_place(p.method_key) from public.payments p where p.shop_id = new.shop_id and p.id = new.payment_id));
  end if;
  return null;
end
$$;

revoke all on function private.cf_write(uuid, text, text, uuid, text, timestamptz, bigint, text, text), private.cf_place(text),
  private.cf_post_payment(), private.cf_post_refund() from public;

create trigger cf_payments_post after insert or update of status on public.payments for each row execute function private.cf_post_payment();
create trigger cf_refunds_post after insert or update of status on public.refunds for each row execute function private.cf_post_refund();

-- Backfill what already happened. A payment that was later refunded was still received: confirmed_at tells that.
select private.cf_write(p.shop_id, p.currency, 'payment', p.id, 'payment_received', p.confirmed_at, p.amount_minor, private.cf_place(p.method_key), 'income')
  from public.payments p where p.confirmed_at is not null and p.status in ('confirmed', 'partially_refunded', 'refunded');
select private.cf_write(r.shop_id, r.currency, 'refund', r.id, 'refund_paid', r.completed_at, r.amount_minor, 'refunds', private.cf_place(p.method_key))
  from public.refunds r join public.payments p on p.shop_id = r.shop_id and p.id = r.payment_id where r.status = 'completed';
