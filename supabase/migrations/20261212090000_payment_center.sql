-- NEW only exists inside triggers. Preserve the original RPC and grants.
create or replace function public.set_store_checkout_provider(p_store_id uuid, p_provider text)
returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_provider = 'square' then
    perform 1 from public.store_square_settings where store_id = p_store_id
      and location_id is not null and connection_status = 'connected' for share;
    if not found then return false; end if;
  end if;
  update public.stores set active_payment_provider = p_provider where id = p_store_id;
  return found;
end;
$$;
revoke all on function public.set_store_checkout_provider(uuid,text) from public, anon, authenticated;
grant execute on function public.set_store_checkout_provider(uuid,text) to service_role;

-- Only an explicit activation may enable Hosted Checkout. Never rewrite old orders.
create function public.activate_store_clover(p_store_id uuid, p_merchant text, p_environment text)
returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
declare was_enabled boolean;
begin
  select enabled into was_enabled from public.store_clover_settings
    where store_id=p_store_id and merchant_id=p_merchant and environment=p_environment
      and length(private_token)>0 and length(webhook_secret)>0 for update;
  if not found then return false; end if;
  if not was_enabled then
    if exists (select 1 from public.orders where store_id=p_store_id
        and checkout_payment_provider is null and payment_status='pending'
        and deleted_at is null and status not in ('cancelled','canceled')) then
      return false;
    end if;
    update public.store_clover_settings set enabled=true where store_id=p_store_id;
  end if;
  if not public.set_store_checkout_provider(p_store_id,'clover') then
    raise exception 'Store unavailable';
  end if;
  return true;
end;
$$;
revoke all on function public.activate_store_clover(uuid,text,text) from public, anon, authenticated;
grant execute on function public.activate_store_clover(uuid,text,text) to service_role;
