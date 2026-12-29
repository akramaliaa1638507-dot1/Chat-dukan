-- Phase 271, migration 110: model prices are in USD, shop budgets are in the shop's currency, so every PKR shop was refused
-- (currency_mismatch). Staff now enter how much 1 USD is in a currency, and the price is converted for the call. Forward-only.
create table private.ai_fx_rates (
  currency text primary key check (currency ~ '^[A-Z]{3}$' and currency <> 'USD'),
  per_usd_micro bigint not null check (per_usd_micro between 1 and 100000000000),
  updated_at timestamptz not null default now()
);
alter table private.ai_fx_rates enable row level security;
revoke all on private.ai_fx_rates from public;

-- The price in the asked currency. A USD price is converted (rounded up) when a rate exists. Otherwise the stored price is returned as it is,
-- and the gateway refuses it as currency_mismatch.
create function private.ai_get_price(p_provider text, p_model text, p_currency text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_price jsonb := private.ai_get_price(p_provider, p_model); v_rate numeric;
begin
  if v_price is null or v_price ->> 'currency' <> 'USD' or p_currency is null or p_currency = 'USD' then return v_price; end if;
  select f.per_usd_micro into v_rate from private.ai_fx_rates f where f.currency = p_currency;
  if v_rate is null then return v_price; end if;
  return v_price || jsonb_build_object(
    'currency', p_currency,
    'input_per_million_micro', ceil((v_price ->> 'input_per_million_micro')::numeric * v_rate / 1000000)::bigint,
    'output_per_million_micro', ceil((v_price ->> 'output_per_million_micro')::numeric * v_rate / 1000000)::bigint,
    'audio_per_minute_micro', ceil((v_price ->> 'audio_per_minute_micro')::numeric * v_rate / 1000000)::bigint);
end
$$;

create function private.admin_ai_fx_rates() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  return (select coalesce(jsonb_agg(jsonb_build_object('currency', f.currency, 'per_usd_micro', f.per_usd_micro, 'updated_at', f.updated_at) order by f.currency), '[]'::jsonb)
            from private.ai_fx_rates f);
end
$$;

create function private.admin_ai_set_fx_rate(p_currency text, p_per_usd_micro bigint, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' or p_currency = 'USD' or p_per_usd_micro is null or p_per_usd_micro not between 1 and 100000000000 then
    raise exception 'bad rate' using errcode = 'CD067';
  end if;
  insert into private.ai_fx_rates (currency, per_usd_micro) values (p_currency, p_per_usd_micro)
    on conflict (currency) do update set per_usd_micro = excluded.per_usd_micro, updated_at = now();
  perform private.ai_admin_log('model', 'fx:' || p_currency, jsonb_build_object('per_usd_micro', p_per_usd_micro), p_reason);
end
$$;

revoke all on function private.ai_get_price(text, text, text), private.admin_ai_fx_rates(), private.admin_ai_set_fx_rate(text, bigint, text) from public;
grant execute on function private.ai_get_price(text, text, text) to app_worker;
grant execute on function private.admin_ai_fx_rates(), private.admin_ai_set_fx_rate(text, bigint, text) to app_api;
