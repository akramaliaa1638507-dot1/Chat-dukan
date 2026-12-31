-- Phase 285: the numbers the merchant assistant may talk about. Totals only: no id, no name, no free text.
-- Same guard as the other AI reports (an AI run in a shop), plus the shop's plan must include CashFlow.
create function private.ai_report_cashflow()
returns table (currency text, cash bigint, bank bigint, wallet bigint, receivable bigint, payable bigint,
  month_income bigint, month_refunds bigint, month_expense bigint, last_month_income bigint, last_month_expense bigint, day_of_month integer, days_in_month integer)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
begin
  if not private.shop_has_product(v_shop, 'cashflow') then
    return;
  end if;
  return query
    with s as (select sh.timezone as tz, date_trunc('month', now() at time zone sh.timezone) as this_month from public.shops sh where sh.id = v_shop),
    l as (
      select j.currency as cur, e.account as acc, case e.side when 'debit' then e.amount_minor else -e.amount_minor end as d,
             date_trunc('month', j.occurred_at at time zone s.tz) = s.this_month as now_m,
             date_trunc('month', j.occurred_at at time zone s.tz) = s.this_month - interval '1 month' as last_m
        from public.cf_entries e join public.cf_journals j on j.shop_id = e.shop_id and j.id = e.journal_id cross join s
       where e.shop_id = v_shop
    )
    select l.cur,
      coalesce(sum(l.d) filter (where l.acc = 'cash'), 0)::bigint,
      coalesce(sum(l.d) filter (where l.acc = 'bank'), 0)::bigint,
      coalesce(sum(l.d) filter (where l.acc = 'wallet'), 0)::bigint,
      coalesce(sum(l.d) filter (where l.acc = 'receivable'), 0)::bigint,
      coalesce(-sum(l.d) filter (where l.acc = 'payable'), 0)::bigint,
      coalesce(-sum(l.d) filter (where l.acc = 'income' and l.now_m), 0)::bigint,
      coalesce(sum(l.d) filter (where l.acc = 'refunds' and l.now_m), 0)::bigint,
      coalesce(sum(l.d) filter (where l.acc in ('expense', 'fees') and l.now_m), 0)::bigint,
      coalesce(-sum(l.d) filter (where l.acc = 'income' and l.last_m), 0)::bigint,
      coalesce(sum(l.d) filter (where l.acc in ('expense', 'fees') and l.last_m), 0)::bigint,
      (select extract(day from now() at time zone s.tz)::integer from s),
      (select extract(day from s.this_month + interval '1 month' - interval '1 day')::integer from s)
    from l group by l.cur order by l.cur;
end
$$;
revoke all on function private.ai_report_cashflow() from public;
grant execute on function private.ai_report_cashflow() to app_worker;
