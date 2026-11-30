begin;

-- Public storefront fields only. The view deliberately uses the migration
-- owner's privileges so that private settings can remain behind tenant RLS.
create view public.storefront_settings with (security_barrier = true) as
select s.id, s.store_id, s.store_name, s.slogan, s.phone, s.whatsapp,
       s.email, s.address, s.city, s.facebook, s.instagram,
       s.minimum_order, s.delivery_fee, s.menu_delivery_fee, s.free_delivery_from,
       s.delivery_message, s.logo_url, s.favicon_url, s.hide_products_without_images,
       s.show_hero, s.show_promotions, s.show_featured_products, s.show_categories,
       s.show_combos, s.show_products, s.show_delivery_banner, s.show_help_card, s.show_footer,
       s.menu_timezone, s.menu_orders_paused, s.menu_pause_message, s.menu_estimated_prep_minutes,
       s.menu_show_usd_equivalent, s.menu_cup_per_usd, s.menu_exchange_rate_source,
       s.menu_exchange_rate_updated_at, s.menu_cup_per_eur, s.menu_eur_exchange_rate_source,
       s.menu_eur_exchange_rate_updated_at
from public.store_settings s
join public.stores tenant on tenant.id = s.store_id
where tenant.is_active;
revoke all on public.storefront_settings from public, anon, authenticated;
grant select on public.storefront_settings to anon, authenticated, service_role;

create schema if not exists private;

create function private.p0_store_role(tenant uuid, allowed_roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active
      and (p.role = 'super_admin' or exists (
        select 1 from public.store_users m
        join public.stores s on s.id = m.store_id and s.is_active
        where m.user_id = p.id and m.store_id = tenant and m.active
          and (allowed_roles is null or m.role = any(allowed_roles))
      ))
  );
$$;
revoke all on function private.p0_store_role(uuid, text[]) from public, anon, authenticated;
grant execute on function private.p0_store_role(uuid, text[]) to authenticated;

create table private.p0_document_links (
  token uuid primary key default gen_random_uuid(),
  shipment_id text not null references public.shipments(id) on delete cascade,
  receipt_id uuid references public.payment_receipts(id) on delete cascade,
  created_by uuid,
  expires_at timestamptz not null default (now() + interval '30 days')
);
create index p0_document_links_shipment_idx on private.p0_document_links (shipment_id);
create index p0_document_links_receipt_idx on private.p0_document_links (receipt_id) where receipt_id is not null;
alter table private.p0_document_links enable row level security;
revoke all on private.p0_document_links from public, anon, authenticated;

-- Only an authenticated operator of the document's own store can mint or
-- revoke a link. The URL contains a random capability, never a folio.
create function public.manage_shipping_document_link(
  p_shipment_id text, p_receipt_folio text default null, p_revoke boolean default false
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  tenant uuid;
  receipt uuid;
  link_token uuid;
begin
  select s.store_id into tenant from public.shipments s
  where s.id = p_shipment_id and s.deleted_at is null;
  if tenant is null or not private.p0_store_role(tenant, array['OWNER','ADMIN','OPERATIONS','BILLER']) then
    raise exception 'Documento no disponible' using errcode = '42501';
  end if;
  if p_receipt_folio is not null then
    select r.id into receipt from public.payment_receipts r
    where r.shipment_id = p_shipment_id and r.store_id = tenant and r.folio = p_receipt_folio;
    if receipt is null then
      raise exception 'Documento no disponible' using errcode = '42501';
    end if;
  end if;
  if p_revoke then
    delete from private.p0_document_links
    where shipment_id = p_shipment_id and receipt_id is not distinct from receipt;
    return null;
  end if;
  insert into private.p0_document_links (shipment_id, receipt_id, created_by)
  values (p_shipment_id, receipt, auth.uid())
  returning token into link_token;
  return link_token;
end;
$$;
revoke all on function public.manage_shipping_document_link(text, text, boolean) from public, anon, authenticated;
grant execute on function public.manage_shipping_document_link(text, text, boolean) to authenticated;

-- The server calls this only after validating the portal credentials.
create function public.create_customer_shipping_document_link(
  p_store_id uuid, p_customer_id uuid, p_shipment_id text
) returns uuid language sql security definer set search_path = '' as $$
  insert into private.p0_document_links (shipment_id, expires_at)
  select s.id, now() + interval '15 minutes'
  from public.shipments s
  where s.id = p_shipment_id and s.store_id = p_store_id
    and s.customer_id = p_customer_id and s.deleted_at is null
  returning token;
$$;
revoke all on function public.create_customer_shipping_document_link(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_customer_shipping_document_link(uuid, uuid, text) to service_role;

create function public.read_shipping_document(p_token uuid, p_receipt boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p_receipt then jsonb_build_object(
      'receipt', jsonb_build_object(
        'store_id', s.store_id, 'folio', r.folio, 'amount', r.amount,
        'payment_method', r.payment_method, 'created_at', r.created_at
      ),
      'shipment', jsonb_build_object('tracking_code', s.tracking_code)
    ) else jsonb_build_object(
      'shipment', jsonb_build_object(
        'store_id', s.store_id, 'tracking_code', s.tracking_code, 'created_at', s.created_at,
        'sender_name', s.sender_name, 'sender_phone', s.sender_phone,
        'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone,
        'recipient_address', s.recipient_address, 'location', s.location,
        'contains_package', s.contains_package, 'contains_money', s.contains_money,
        'service_type_name', s.service_type_name, 'service_price', s.service_price,
        'amount_paid', s.amount_paid, 'balance_due', s.balance_due, 'extra_fees_total', s.extra_fees_total,
        'discount_amount', s.discount_amount, 'package_number', s.package_number,
        'package_contents', s.package_contents, 'physical_products', s.physical_products,
        'physical_products_total', s.physical_products_total, 'store_products', s.store_products,
        'store_products_total', s.store_products_total, 'money_amount', s.money_amount,
        'money_commission_rate', s.money_commission_rate, 'money_commission', s.money_commission,
        'money_discount', s.money_discount, 'money_total', s.money_total,
        'money_delivery_amount', s.money_delivery_amount, 'money_delivery_currency', s.money_delivery_currency,
        'money_exchange_rate', s.money_exchange_rate, 'weight_lb', s.weight_lb, 'rate_per_lb', s.rate_per_lb,
        'products_only', s.products_only, 'package_billing_mode', s.package_billing_mode,
        'weight_subtotal', s.weight_subtotal
      ),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'item_type', i.item_type, 'description', i.description,
          'quantity', i.quantity, 'unit', i.unit, 'unit_price', i.unit_price,
          'discount_amount', i.discount_amount, 'total', i.total
        ) order by i.sort_order, i.created_at)
        from public.shipment_items i where i.shipment_id = s.id and i.store_id = s.store_id
      ), '[]'::jsonb)
    ) end
  from private.p0_document_links l
  join public.shipments s on s.id = l.shipment_id and s.deleted_at is null
  join public.stores tenant on tenant.id = s.store_id and tenant.is_active
  left join public.payment_receipts r on r.id = l.receipt_id
    and r.store_id = s.store_id and r.shipment_id = s.id
  where l.token = p_token and l.expires_at > now()
    and ((p_receipt and r.id is not null) or (not p_receipt and l.receipt_id is null));
$$;
revoke all on function public.read_shipping_document(uuid, boolean) from public, anon, authenticated;
grant execute on function public.read_shipping_document(uuid, boolean) to anon, authenticated;
commit;
