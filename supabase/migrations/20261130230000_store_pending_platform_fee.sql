begin;

-- Store dashboards need a balance, while invoice allocations remain private.
create function public.get_store_pending_platform_fee(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  cutoff timestamptz;
  store_start timestamptz;
begin
  if auth.uid() is null or not coalesce(public.user_has_store_access(p_store_id),false) then
    raise exception 'Acceso a la tienda requerido' using errcode='42501';
  end if;

  select s.created_at into store_start from public.stores s where s.id=p_store_id;
  select max(s.period_end) into cutoff
    from public.platform_fee_settlements s where s.store_id=p_store_id;

  return (
    select jsonb_build_object(
      'periodStart',coalesce(min(coalesce(o.lym_confirmed_at,o.created_at)),cutoff,store_start,now()),
      'salesAmount',coalesce(round(sum(o.total)::numeric,2),0),
      'feeAmount',coalesce(sum(round(o.platform_fee_amount,2)),0),
      'ordersCount',count(*)
    )
    from public.orders o
    where o.store_id=p_store_id
      and o.source_shipment_id is null
      and round(o.platform_fee_amount,2)>0
      and (cutoff is null or o.created_at>cutoff)
      and not exists (
        select 1
        from private.saas_billed_commissions b
        join public.saas_subscription_invoices i on i.id=b.invoice_id
        where b.kind='order' and b.source_id=o.id::text
          and i.store_id=p_store_id and i.status='paid'
      )
  );
end $$;

revoke all on function public.get_store_pending_platform_fee(uuid) from public,anon;
grant execute on function public.get_store_pending_platform_fee(uuid) to authenticated;

commit;
