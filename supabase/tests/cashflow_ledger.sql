-- Phase 275: migration 111. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2750000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'a275@example.test');
insert into public.profiles (user_id) values ('f2750000-0000-4000-8000-000000000001');
set local role app_api;
select set_config('app.user_id', 'f2750000-0000-4000-8000-000000000001', true);
select set_config('test.shop', private.create_shop('f2750000-0000-4000-8000-000000000001', 'Ledger shop', 'ledger-shop-275', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop'), true);
do $$
declare
  v_shop uuid := current_setting('test.shop')::uuid;
  v_source uuid := gen_random_uuid();
  v_lines jsonb := '[{"account":"cash","side":"debit","amountMinor":500},{"account":"income","side":"credit","amountMinor":500}]';
  v_first uuid; v_again uuid; v_back uuid;
begin
  v_first := private.cf_post_journal(v_shop, 'PKR', 'payment', v_source, 'payment_received', now(), v_lines);
  v_again := private.cf_post_journal(v_shop, 'PKR', 'payment', v_source, 'payment_received', now(), v_lines);
  if v_first is distinct from v_again then raise exception 'a retry must not post twice'; end if;
  begin
    perform private.cf_post_journal(v_shop, 'PKR', 'payment', v_source, 'payment_received', now(), replace(v_lines::text, '500', '600')::jsonb);
    raise exception 'a different amount under one key must fail';
  exception when sqlstate 'CD182' then null;
  end;
  begin
    perform private.cf_post_journal(v_shop, 'PKR', 'payment', gen_random_uuid(), 'payment_received', now(),
      '[{"account":"cash","side":"debit","amountMinor":5},{"account":"income","side":"credit","amountMinor":4}]');
    raise exception 'unbalanced must fail';
  exception when sqlstate 'CD181' then null;
  end;
  v_back := private.cf_reverse_journal(v_shop, v_first);
  if private.cf_reverse_journal(v_shop, v_first) is distinct from v_back then raise exception 'one reversal only'; end if;
  if (select sum(case side when 'debit' then amount_minor else -amount_minor end) from public.cf_entries where account = 'cash') <> 0 then
    raise exception 'the reversal must undo the cash';
  end if;
  begin
    insert into public.cf_entries (shop_id, journal_id, account, side, amount_minor) values (v_shop, v_first, 'cash', 'debit', 1);
    raise exception 'no direct insert';
  exception when insufficient_privilege then null;
  end;
end $$;
-- Check the journals so far, then go back: a journal gets its lines AFTER it, so the check must wait for the end.
set constraints all immediate;
set constraints all deferred;
reset role;
-- Phase 276, migration 112: a confirmed payment and a completed refund post themselves once.
set local session_replication_role = replica;
insert into public.orders (id, shop_id, order_number, customer_id, status, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key, cancel_reason) values
  ('f2750000-0000-4000-8000-000000000a11', current_setting('test.shop')::uuid, 1, gen_random_uuid(), 'cancelled', 'PKR', 5000, 5000, 'merchant', 'idem-275-order', 'test reason');
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, status, verification_level, refunded_minor, idempotency_key) values
  ('f2750000-0000-4000-8000-000000000f01', current_setting('test.shop')::uuid, 'f2750000-0000-4000-8000-000000000a11', 'cod', 5000, 'PKR', 'pending', 'none', 0, 'pay-idem-275');
set local session_replication_role = origin;
-- Only the posting triggers are under test here; the state machine has its own tests.
alter table public.payments disable trigger user;
alter table public.payments enable trigger cf_payments_post;
update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', confirmed_at = now() where id = 'f2750000-0000-4000-8000-000000000f01';
alter table public.refunds disable trigger user;
alter table public.refunds enable trigger cf_refunds_post;
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, idempotency_key, completed_at, decided_by, decided_at) values
  ('f2750000-0000-4000-8000-000000000e01', current_setting('test.shop')::uuid, 'f2750000-0000-4000-8000-000000000f01', 'f2750000-0000-4000-8000-000000000a11', 2000, 'PKR', 'completed', 'manual', 'goodwill', 'system', 'ref-idem-275', now(), 'f2750000-0000-4000-8000-000000000001', now());
do $$
begin
  if (select sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end) from public.cf_entries e join public.cf_journals j on j.id = e.journal_id
      where j.source_type in ('payment', 'refund') and j.source_id in ('f2750000-0000-4000-8000-000000000f01', 'f2750000-0000-4000-8000-000000000e01') and e.account = 'cash') is distinct from 3000 then
    raise exception 'cash after a 5000 payment and a 2000 refund must be 3000';
  end if;
end $$;

-- Phase 277, migration 113: a ChatDukan-only plan closes the books to the owner; "CashFlow only" opens them.
delete from public.subscriptions where shop_id = current_setting('test.shop')::uuid;
insert into public.plans (code, name, products) values ('test_no_books', 'No books', '{chatdukan}');
insert into public.subscriptions (shop_id, plan_code, status, current_period_start, current_period_end)
  values (current_setting('test.shop')::uuid, 'test_no_books', 'active', now(), now() + interval '1 day');
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop'), true);
do $$ begin
  if exists (select 1 from public.cf_journals) then raise exception 'a plan without CashFlow must not see the books'; end if;
end $$;
reset role;
update public.subscriptions set plan_code = 'cashflow_only' where shop_id = current_setting('test.shop')::uuid;
set local role app_api;
do $$ begin
  if not exists (select 1 from public.cf_journals) then raise exception 'the owner of a CashFlow only shop must see the books'; end if;
end $$;
reset role;

-- Phase 278: a bill is owed, then paid, then cancelled; the books follow every step.
set local role app_api;
do $$
declare v_shop uuid := current_setting('test.shop')::uuid; v_bank uuid; v_bill uuid; v_payable bigint;
begin
  insert into public.cf_accounts (shop_id, kind, name) values (v_shop, 'bank', 'Test bank') returning id into v_bank;
  insert into public.cf_expenses (shop_id, category, amount_minor, currency, idempotency_key) values (v_shop, 'rent', 700, 'PKR', 'exp-idem-278') returning id into v_bill;
  select coalesce(sum(case side when 'credit' then amount_minor else -amount_minor end), 0) into v_payable from public.cf_entries where account = 'payable';
  if v_payable <> 700 then raise exception 'the unpaid bill must be payable'; end if;
  update public.cf_expenses set paid_account_id = v_bank, paid_at = now() where id = v_bill;
  update public.cf_expenses set cancelled_at = now() where id = v_bill;
  if (select sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end) from public.cf_entries e where e.account = 'expense') <> 0 then
    raise exception 'a cancelled expense must leave nothing';
  end if;
  begin
    update public.cf_expenses set paid_at = null, paid_account_id = null where id = v_bill;
    raise exception 'a cancelled expense must not change';
  exception when sqlstate 'CD180' then null;
  end;
end $$;
reset role;

-- Phase 280: numbers have no gaps, a repeat creates nothing, pay and cancel follow into the books.
set local role app_api;
do $$
declare v_shop uuid := current_setting('test.shop')::uuid; v_a uuid; v_b uuid; v_bank uuid;
  v_lines jsonb := '[{"description":"Box","quantity":2,"unitMinor":150}]';
begin
  v_a := private.cf_issue_invoice(v_shop, 'Test buyer', v_lines, 'inv-idem-1');
  if private.cf_issue_invoice(v_shop, 'Test buyer', v_lines, 'inv-idem-1') <> v_a then raise exception 'a retry must not make a second invoice'; end if;
  v_b := private.cf_issue_invoice(v_shop, 'Test buyer', v_lines, 'inv-idem-2');
  if (select number from public.cf_invoices where id = v_b) <> (select number from public.cf_invoices where id = v_a) + 1 then raise exception 'numbers must follow'; end if;
  select id into v_bank from public.cf_accounts where shop_id = v_shop limit 1;
  if not private.cf_pay_invoice(v_shop, v_a, v_bank) or private.cf_pay_invoice(v_shop, v_a, v_bank) then raise exception 'paid once only'; end if;
  if not private.cf_cancel_invoice(v_shop, v_a) then raise exception 'cancel failed'; end if;
  if (select coalesce(sum(case e.side when 'debit' then e.amount_minor else -e.amount_minor end), 0) from public.cf_entries e where e.account = 'receivable') <> 300 then
    raise exception 'only the second invoice is still owed';
  end if;
end $$;
reset role;

-- Phase 281: the same line is stored once, and only a journal of the same amount can be matched to it.
set local role app_api;
do $$
declare v_shop uuid := current_setting('test.shop')::uuid; v_bank uuid; v_line uuid; v_journal uuid;
begin
  select id into v_bank from public.cf_accounts where shop_id = v_shop and kind = 'bank' limit 1;
  insert into public.cf_statement_lines (shop_id, account_id, line_date, amount_minor, dedupe_key) values (v_shop, v_bank, current_date, 300, 'k1') returning id into v_line;
  insert into public.cf_statement_lines (shop_id, account_id, line_date, amount_minor, dedupe_key) values (v_shop, v_bank, current_date, 300, 'k1') on conflict do nothing;
  if (select count(*) from public.cf_statement_lines) <> 1 then raise exception 'one line only'; end if;
  select j.id into v_journal from public.cf_journals j where j.posting_kind = 'payment_received' limit 1;
  begin
    update public.cf_statement_lines set matched_journal_id = v_journal, matched_at = now() where id = v_line;
    raise exception 'a different amount must not match';
  exception when sqlstate 'CD182' then null;
  end;
end $$;
reset role;

-- Phase 282: a key sees its shop, a read key cannot write, a retry creates nothing twice, a revoked key is dead.
insert into public.cf_api_keys (shop_id, name, key_hash, can_write) values
  (current_setting('test.shop')::uuid, 'read', repeat('a', 64), false), (current_setting('test.shop')::uuid, 'write', repeat('b', 64), true);
set local role app_api;
do $$
declare v_first uuid;
begin
  if not exists (select 1 from private.cf_api_balances(repeat('a', 64))) then raise exception 'a read key must see balances'; end if;
  begin
    perform private.cf_api_add_expense(repeat('a', 64), 'rent', 100, null, 'api-idem-1');
    raise exception 'a read key must not write';
  exception when sqlstate 'CD184' then null;
  end;
  v_first := private.cf_api_add_expense(repeat('b', 64), 'rent', 100, null, 'api-idem-1');
  if private.cf_api_add_expense(repeat('b', 64), 'rent', 100, null, 'api-idem-1') <> v_first then raise exception 'no second expense'; end if;
  update public.cf_api_keys set revoked_at = now() where name = 'read';
  begin
    perform private.cf_api_balances(repeat('a', 64));
    raise exception 'a revoked key must fail';
  exception when sqlstate 'CD183' then null;
  end;
end $$;
reset role;

-- Phase 283: a brand new shop can start as CashFlow only; the retry is harmless.
set local role app_api;
select set_config('app.user_id', 'f2750000-0000-4000-8000-000000000001', true);
select set_config('test.new_shop', private.create_shop('f2750000-0000-4000-8000-000000000001', 'Books only', 'books-only-283', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.shop_id', current_setting('test.new_shop'), true);
select private.cf_start_only(current_setting('test.new_shop')::uuid);
select private.cf_start_only(current_setting('test.new_shop')::uuid);
do $$ begin
  if private.shop_has_product(current_setting('test.new_shop')::uuid, 'chatdukan') then raise exception 'selling must be off'; end if;
  if (select status from public.shops where id = current_setting('test.new_shop')::uuid) <> 'active' then raise exception 'the shop must be active'; end if;
end $$;
reset role;
-- Phase 285: only an AI run in a shop may read the totals.
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop'), true);
select set_config('app.actor_type', 'ai', true);
do $$ begin
  if not exists (select 1 from private.ai_report_cashflow()) then raise exception 'the assistant must get totals'; end if;
  perform set_config('app.actor_type', 'user', true);
  begin
    perform 1 from private.ai_report_cashflow();
    raise exception 'only an AI run may call the report';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- Phase 286: a finished trial can read and cannot write.
select set_config('app.actor_type', 'user', true);
update public.subscriptions set current_period_start = now() - interval '15 days', current_period_end = now() - interval '1 day'
  where shop_id = current_setting('test.new_shop')::uuid;
set local role app_api;
select set_config('app.user_id', 'f2750000-0000-4000-8000-000000000001', true);
select set_config('app.shop_id', current_setting('test.new_shop'), true);
do $$
declare v_shop uuid := current_setting('test.new_shop')::uuid;
begin
  begin
    insert into public.cf_accounts (shop_id, kind, name) values (v_shop, 'cash', 'After trial');
    raise exception 'a finished trial must not write';
  exception when insufficient_privilege then null;
  end;
  perform count(*) from public.cf_accounts;
end $$;
reset role;
-- Every journal of this file must balance.
set constraints all immediate;
rollback;
