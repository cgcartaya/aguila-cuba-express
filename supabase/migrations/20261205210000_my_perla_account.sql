-- "Mi cuenta con Perla": lo que cada agencia lleva acumulado con la plataforma y sus facturas de Perla.
-- Solo lectura para los miembros de la tienda. Usa el mismo cálculo que la facturación mensual
-- (private.saas_billing_quote), así lo que ve la agencia coincide con lo que se le factura.
create or replace function public.get_my_perla_account(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  store public.stores;
  month_start date := (date_trunc('month', now() at time zone 'America/New_York'))::date;
  start_at timestamptz;
  quote jsonb;
begin
  if auth.uid() is null or not coalesce(public.user_has_store_access(p_store), false) then
    raise exception 'Acceso a la tienda requerido' using errcode = '42501';
  end if;
  select * into store from public.stores where id = p_store;
  if not found then raise exception 'Tienda no encontrada.'; end if;
  start_at := month_start::timestamp at time zone 'America/New_York';
  quote := private.saas_billing_quote(p_store, month_start);

  return jsonb_build_object(
    'store', jsonb_build_object('name', store.name, 'plan', store.plan, 'monthlyPrice', store.monthly_price,
      'paymentStatus', store.payment_status, 'nextPaymentDate', store.next_payment_date, 'lastPaymentDate', store.last_payment_date),
    'month', month_start,
    -- Este mes hasta hoy (lo que irá en la próxima factura de Perla).
    'current', jsonb_build_object(
      'subscription', quote->'subscription', 'orders', quote->'orders', 'shipping', quote->'shipping', 'total', quote->'subtotal',
      'orderCount', jsonb_array_length(quote->'order_rows'),
      'byType', coalesce((select jsonb_agg(jsonb_build_object('type', t.kind, 'count', t.n, 'amount', t.amount) order by t.kind)
        from (select case when c.operation_type = 'billing' then 'invoice' else 'shipment' end kind, count(*) n, sum(c.amount) amount
          from public.shipping_platform_charges c
          where c.store_id = p_store and c.created_at >= start_at
            and not exists (select 1 from private.saas_billed_commissions b where b.kind = 'shipping' and b.source_id = c.shipment_id)
          group by 1) t), '[]'::jsonb)
    ),
    -- Comisiones de meses anteriores que todavía no se han facturado.
    'unbilledPrevious', jsonb_build_object(
      'count', (select count(*) from public.shipping_platform_charges c where c.store_id = p_store and c.created_at < start_at
        and not exists (select 1 from private.saas_billed_commissions b where b.kind = 'shipping' and b.source_id = c.shipment_id)),
      'amount', coalesce((select sum(c.amount) from public.shipping_platform_charges c where c.store_id = p_store and c.created_at < start_at
        and not exists (select 1 from private.saas_billed_commissions b where b.kind = 'shipping' and b.source_id = c.shipment_id)), 0)
    ),
    'rates', jsonb_build_object(
      'perInvoice', (select nullif(b.fee_per_folio, 0) from public.billing_module_settings b where b.store_id = p_store and b.fee_since is not null),
      'perShipment', (select nullif(b.fee_per_operation, 0) from public.shipping_platform_billing b where b.store_id = p_store and b.enabled),
      'orderPercent', case when store.platform_fee_enabled then store.platform_fee_percent end,
      'orderFixed', nullif(store.platform_order_fixed_fee, 0)
    ),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'status', i.status,
        'issuedOn', i.issued_on, 'dueOn', i.due_on, 'period', coalesce(to_char(i.billing_month, 'YYYY-MM'), i.period),
        'subscription', i.subscription_amount, 'orders', i.order_commission, 'shipping', i.shipping_commission,
        'total', i.total, 'paid', i.paid, 'balance', greatest(i.total - coalesce(i.paid, 0), 0)) order by i.issued_on desc, i.number desc)
      from public.saas_subscription_invoices i where i.store_id = p_store and i.status in ('pending', 'paid')), '[]'::jsonb),
    'openBalance', coalesce((select sum(greatest(i.total - coalesce(i.paid, 0), 0)) from public.saas_subscription_invoices i
      where i.store_id = p_store and i.status = 'pending'), 0),
    -- Historial de los últimos 12 meses: operaciones con comisión por mes.
    'history', coalesce((select jsonb_agg(jsonb_build_object('month', h.month, 'invoices', h.invoices, 'shipments', h.shipments, 'amount', h.amount) order by h.month desc)
      from (select to_char(c.created_at at time zone 'America/New_York', 'YYYY-MM') as month,
          count(*) filter (where c.operation_type = 'billing') invoices,
          count(*) filter (where c.operation_type <> 'billing') shipments, sum(c.amount) amount
        from public.shipping_platform_charges c
        where c.store_id = p_store and c.created_at >= (month_start - interval '11 months')::timestamp at time zone 'America/New_York'
        group by 1) h), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_my_perla_account(uuid) from public, anon;
grant execute on function public.get_my_perla_account(uuid) to authenticated;
