begin;

-- Enable WF Cargo in the shared physical catalog and shipment stock trigger.
alter policy physical_catalog_access on public.physical_store_products
  using (
    public.has_store_access(store_id) and exists (
      select 1 from public.stores s where s.id = store_id
        and (s.subdomain in ('alvarez-travel', 'luxury-travel-point') or s.slug in ('xpress', 'wf-cago'))
        and s.is_active and s.module_shipping_enabled
    )
  )
  with check (
    public.has_store_access(store_id) and exists (
      select 1 from public.stores s where s.id = store_id
        and (s.subdomain in ('alvarez-travel', 'luxury-travel-point') or s.slug in ('xpress', 'wf-cago'))
        and s.is_active and s.module_shipping_enabled
    )
  );

create or replace function private.normalize_physical_products()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  old_lines jsonb := '[]';
  lines jsonb := '[]';
  canonical jsonb := '[]';
  tenant uuid;
  is_luxury boolean;
  uses_tracked_packages boolean;
  is_wf boolean;
  old_active boolean := false;
  new_active boolean := false;
  product public.physical_store_products;
  product_id uuid;
  item jsonb;
  previous jsonb;
  qty integer;
  old_qty integer;
  delta integer;
  unit_price numeric;
  subtotal numeric := 0;
begin
  if tg_op <> 'INSERT' then
    tenant := old.store_id;
    old_lines := old.physical_products;
    old_active := coalesce(old.delivered, false) or (old.status is distinct from 'cancelled' and old.deleted_at is null);
  end if;
  if tg_op <> 'DELETE' then
    if tenant is not null and tenant is distinct from new.store_id then
      raise exception 'No se puede cambiar la tienda de este envío.';
    end if;
    tenant := new.store_id;
    lines := new.physical_products;
    new_active := coalesce(new.delivered, false) or (new.status is distinct from 'cancelled' and new.deleted_at is null);
  end if;

  select coalesce(s.subdomain = 'luxury-travel-point', false), s.slug in ('xpress','wf-cago'), s.slug = 'wf-cago' into is_luxury, uses_tracked_packages, is_wf
  from public.stores s where s.id = tenant
    and (s.subdomain in ('alvarez-travel', 'luxury-travel-point') or s.slug in ('xpress', 'wf-cago'))
    and s.is_active and s.module_shipping_enabled;
  if not found then raise exception 'Catálogo físico no disponible para esta tienda.'; end if;

  if tg_op <> 'DELETE' and lines <> '[]' then
    if is_luxury then
      if new.products_only then
        if new.trip_id is not null or new.contains_money then
          raise exception 'La entrega local de productos no admite viaje ni remesa.';
        end if;
      elsif (new.contains_package and new.trip_id is null)
        or (not coalesce(new.contains_package, false) and not coalesce(new.contains_money, false)) then
        raise exception 'Añade los productos a un paquete con viaje o a una remesa.';
      end if;
    elsif uses_tracked_packages then
      if not coalesce(new.contains_package, false) or new.products_only then
        raise exception 'Añade los productos de la tienda física a un paquete.';
      end if;
    elsif new.trip_id is null or not coalesce(new.contains_package, false) or new.products_only then
      raise exception 'Los productos de Hialeah requieren un paquete con viaje.';
    end if;
  end if;
  if coalesce(auth.jwt()->>'role', '') <> 'service_role'
    and not public.has_store_access(tenant) then
    raise exception 'No tienes acceso a esta empresa.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(lines) x
    where coalesce(x->>'product_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(x->>'quantity', '') !~ '^[1-9][0-9]{0,2}$'
  ) then raise exception 'Producto o cantidad inválidos en la tienda física.'; end if;
  if exists (
    select 1 from jsonb_array_elements(lines) x group by (x->>'product_id')::uuid having count(*) > 1
  ) then raise exception 'No repitas productos de la tienda física.'; end if;

  -- Lock in the same order across shipments so concurrent sales cannot oversell.
  for product_id in
    select distinct (x->>'product_id')::uuid from jsonb_array_elements(old_lines || lines) x order by 1
  loop
    select * into product from public.physical_store_products p
      where p.id = product_id and p.store_id = tenant for update;
    if not found then raise exception 'Producto de la tienda física no disponible para esta tienda.'; end if;
    select x into item from jsonb_array_elements(lines) x where (x->>'product_id')::uuid = product_id;
    select x into previous from jsonb_array_elements(old_lines) x where (x->>'product_id')::uuid = product_id;
    qty := coalesce((item->>'quantity')::integer, 0);
    old_qty := coalesce((previous->>'quantity')::integer, 0);
    delta := (case when new_active then qty else 0 end) - (case when old_active then old_qty else 0 end);
    if tg_op = 'DELETE' and old.delivered then delta := 0; end if;

    if (qty > old_qty or delta > 0) and (not product.is_active or product.price is null) then
      raise exception 'Producto de la tienda física sin precio o retirado: %', product.name;
    end if;
    if not is_luxury and delta > product.stock then raise exception 'Existencias insuficientes: %', product.name; end if;
    unit_price := coalesce((previous->>'unit_price')::numeric, product.price);
    if qty > 0 then
      if unit_price is null or (item->>'unit_price')::numeric is distinct from unit_price then
        raise exception 'El precio cambió. Vuelve a seleccionar: %', product.name;
      end if;
      canonical := canonical || jsonb_build_array(jsonb_build_object(
        'product_id', product_id, 'name', coalesce(previous->>'name', product.name),
        'quantity', qty, 'unit_price', unit_price
      ) || case when is_luxury or is_wf then jsonb_build_object(
        'weight_lb', case when previous is null then product.weight_lb else (previous->>'weight_lb')::numeric end
      ) else '{}'::jsonb end);
      subtotal := subtotal + qty * unit_price;
    end if;
    if not is_luxury and delta <> 0 then
      update public.physical_store_products set stock = stock - delta where id = product_id;
    end if;
  end loop;

  if tg_op = 'DELETE' then return old; end if;
  new.physical_products := canonical;
  new.physical_products_total := subtotal;
  -- For a mixed invoice, the existing catalog trigger recalculates with both subtotals.
  if new.store_products = '[]' then
    new.service_price := greatest(round(
      (case when new.contains_package and not new.products_only then coalesce(new.weight_subtotal, 0) else 0 end)
      + (case when new.contains_money then coalesce(new.money_total, 0) else 0 end)
      + coalesce(new.extra_fees_total, 0) + subtotal - coalesce(new.discount_amount, 0), 2), 0);
    new.amount_paid := least(greatest(coalesce(new.amount_paid, 0), 0), new.service_price);
    new.balance_due := new.service_price - new.amount_paid;
    new.payment_status := case when new.balance_due = 0 then 'paid' when new.amount_paid > 0 then 'partial' else 'pending' end;
  end if;
  return new;
end $$;

create or replace function private.guard_luxury_physical_stock()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if (tg_op = 'INSERT' and new.stock <> 0 or tg_op = 'UPDATE' and new.stock is distinct from old.stock)
    and exists (select 1 from public.stores where id = new.store_id and slug in ('luxury-travel-point', 'wf-cago'))
    then raise exception 'Registra la reposición o el conteo desde el historial de inventario.'; end if;
  return new;
end;
$$;

-- Copy the active storefront catalog once. Existing physical stock is preserved on retry.
insert into public.physical_store_products
  (store_id, name, category, description, price, stock, is_active, weight_lb)
select product.store_id, product.name, left(product.category,100), left(product.description,500),
  product.price, 500, true,
  case when product.weight > 0 then greatest(0.01,round(
    case product.weight_unit when 'g' then product.weight / 453.59237
      when 'kg' then product.weight / 0.45359237 else product.weight end, 2)) end
from public.products product
join public.stores store on store.id=product.store_id and store.slug='wf-cago'
where product.deleted_at is null and product.is_active
on conflict (store_id, lower(btrim(name))) do nothing;

commit;
