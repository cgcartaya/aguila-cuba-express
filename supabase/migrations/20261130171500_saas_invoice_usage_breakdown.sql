begin;

alter table public.saas_subscription_invoices add column usage_breakdown jsonb;

-- Configure the agreed rate for new operations. Previously recorded charges
-- preserve their actual unit rates and issued invoices remain immutable.
insert into public.shipping_platform_billing(store_id,enabled,fee_per_operation)
select id,true,0.40 from public.stores
where subdomain in ('alvarez-travel','alvares-travel')
on conflict(store_id) do update
set enabled=excluded.enabled, fee_per_operation=excluded.fee_per_operation, updated_at=now();

create or replace function private.saas_billing_quote(p_store uuid,p_month date) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  cutoff timestamptz;
  shipping_only boolean;
  start_at timestamptz;
  end_at timestamptz;
  subscription numeric;
  orders numeric;
  shipping numeric;
  order_rows jsonb;
  shipping_rows jsonb;
  snapshot jsonb;
  month_names text[] := array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
begin
  if p_month is null or extract(day from p_month)<>1
     or p_month>(date_trunc('month',now() at time zone 'America/New_York'))::date then
    raise exception 'Selecciona un mes de facturación válido';
  end if;
  select case when created_at >= ((p_month+interval '1 month') at time zone 'America/New_York')
      then 0 else round(greatest(coalesce(monthly_price,0),0),2) end
    , subdomain in ('alvarez-travel', 'alvares-travel')
    into strict subscription, shipping_only from public.stores where id=p_store;
  if shipping_only then subscription=0; end if;
  if exists (
    select 1 from public.saas_subscription_invoices i
    where i.store_id=p_store and i.status in ('pending','paid') and (
      (i.billing_month=p_month and i.subscription_amount>0) or
      (i.billing_month is null and i.subtotal>0 and lower(trim(i.period)) in (
        to_char(p_month,'YYYY-MM'),
        month_names[extract(month from p_month)::int]||' de '||extract(year from p_month)::int
      ))
    )
  ) then subscription=0; end if;

  start_at=p_month::timestamp at time zone 'America/New_York';
  end_at=((p_month+interval '1 month') at time zone 'America/New_York');
  select max(period_end) into cutoff from public.platform_fee_settlements where store_id=p_store;

  select coalesce(sum(round(o.platform_fee_amount,2)),0),
         coalesce(jsonb_agg(jsonb_build_array(o.id,round(o.platform_fee_amount,2)) order by o.id),'[]')
    into orders,order_rows from public.orders o
    where shipping_only is not true and o.store_id=p_store and o.source_shipment_id is null and round(o.platform_fee_amount,2)>0
      and coalesce(o.lym_confirmed_at,o.created_at)>=start_at
      and coalesce(o.lym_confirmed_at,o.created_at)<end_at
      and (cutoff is null or o.created_at>cutoff)
      and not exists(select 1 from private.saas_billed_commissions b where b.kind='order' and b.source_id=o.id::text);

  select coalesce(sum(c.amount),0),
         coalesce(jsonb_agg(jsonb_build_array(c.shipment_id,c.amount) order by c.shipment_id),'[]')
    into shipping,shipping_rows from public.shipping_platform_charges c
    where c.store_id=p_store and c.created_at>=start_at and c.created_at<end_at
      and not exists(select 1 from private.saas_billed_commissions b where b.kind='shipping' and b.source_id=c.shipment_id);

  snapshot=jsonb_build_object('subscription',subscription,'orders',orders,'shipping',shipping,
    'subtotal',subscription+orders+shipping,'order_rows',order_rows,'shipping_rows',shipping_rows);
  return snapshot||jsonb_build_object('revision',md5(snapshot::text));
end $$;
-- Store only customer-facing aggregates, using the very same set of
-- charge rows that the accounting command accepted for this draft.
create function private.snapshot_saas_invoice_usage() returns trigger
language plpgsql set search_path='' as $$
declare
  quote jsonb;
begin
  quote=private.saas_billing_quote(new.store_id,new.billing_month);
  if quote->>'revision' is distinct from new.quote_revision then
    raise exception 'Los importes cambiaron. Actualiza la cotización y vuelve a revisar la factura';
  end if;

  new.usage_breakdown=jsonb_build_object(
    'order_count',jsonb_array_length(quote->'order_rows'),
    'shipping_rates',(
      select coalesce(jsonb_agg(jsonb_build_object('rate',rate,'count',operations) order by rate),'[]')
      from (
        select (entry->>1)::numeric as rate,count(*) as operations
        from jsonb_array_elements(quote->'shipping_rows') entry
        group by (entry->>1)::numeric
      ) rates
    )
  );
  return new;
end $$;
revoke all on function private.snapshot_saas_invoice_usage() from public,anon,authenticated;
create trigger snapshot_saas_invoice_usage
before insert on public.saas_subscription_invoices
for each row when (new.billing_month is not null)
execute function private.snapshot_saas_invoice_usage();

commit;
