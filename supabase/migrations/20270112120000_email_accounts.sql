-- Phase 208, migration 80: an email address is also a connected integration account, so the webhook framework finds its shop
-- with private.resolve_integration_account. Forward-only. NOT run yet.
create function private.email_address_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
  values (new.shop_id, 'email', 'email', 'connected', new.local_part);
  return new;
end
$$;
revoke all on function private.email_address_account() from public;
create trigger email_addresses_account after insert on public.email_addresses
  for each row execute function private.email_address_account();

insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
select shop_id, 'email', 'email', 'connected', local_part from public.email_addresses;
