begin;
set local lock_timeout = '5s';

drop policy if exists shipments_open_temp on public.shipments;
revoke all on public.shipments from public, anon;
revoke truncate, trigger, references on public.shipments from authenticated;
create policy p0_shipments_read on public.shipments for select to authenticated
  using (private.p0_store_role(store_id, array['OWNER','ADMIN','OPERATIONS','BILLER','DISPATCHER','VIEWER','ASSIGNER','SHIPPING_CATALOG']));
create policy p0_shipments_insert on public.shipments for insert to authenticated
  with check (private.p0_store_role(store_id, array['OWNER','ADMIN','OPERATIONS','BILLER']));
create policy p0_shipments_update on public.shipments for update to authenticated
  using (private.p0_store_role(store_id, array['OWNER','ADMIN','OPERATIONS','BILLER','DISPATCHER','ASSIGNER','SHIPPING_CATALOG']))
  with check (private.p0_store_role(store_id, array['OWNER','ADMIN','OPERATIONS','BILLER','DISPATCHER','ASSIGNER','SHIPPING_CATALOG']));
create policy p0_shipments_delete on public.shipments for delete to authenticated
  using (private.p0_store_role(store_id, array['OWNER','ADMIN','OPERATIONS','BILLER']));

drop policy if exists "Allow all store_settings" on public.store_settings;
revoke all on public.store_settings from public, anon;
revoke truncate, trigger, references on public.store_settings from authenticated;
create policy p0_store_settings_read on public.store_settings for select to authenticated
  using (private.p0_store_role(store_id, null));
create policy p0_store_settings_write on public.store_settings for all to authenticated
  using (private.p0_store_role(store_id, array['OWNER','ADMIN']))
  with check (private.p0_store_role(store_id, array['OWNER','ADMIN']));

drop policy if exists "Allow public select order_items" on public.order_items;
drop policy if exists "Allow public insert order_items" on public.order_items;
revoke all on public.order_items from public, anon, authenticated;
grant select on public.order_items to authenticated;
create policy p0_order_items_member_read on public.order_items for select to authenticated
  using (exists (
    select 1 from public.orders o where o.id = order_id and private.p0_store_role(o.store_id, null)
  ));

revoke execute on function public.get_public_shipping_invoice(text) from public, anon, authenticated;
revoke execute on function public.get_public_payment_receipt(text) from public, anon, authenticated;

drop policy if exists "Allow delete product images" on public.product_images;
drop policy if exists "Allow insert product images" on public.product_images;
drop policy if exists "Allow update product images" on public.product_images;
revoke insert, update, delete, truncate, references, trigger on public.product_images from public, anon;
revoke truncate, references, trigger on public.product_images from authenticated;
create policy p0_product_image_write on public.product_images for all to authenticated
  using (exists (
    select 1 from public.products p where p.id = product_id
    and private.p0_store_role(p.store_id, array['OWNER','ADMIN','SHIPPING_CATALOG','LYM_SALES'])
  ))
  with check (exists (
    select 1 from public.products p where p.id = product_id
    and private.p0_store_role(p.store_id, array['OWNER','ADMIN','SHIPPING_CATALOG','LYM_SALES'])
  ));

-- Public buckets retain their URLs. Writes require either a store namespace,
-- a verified product namespace, or the caller's own avatar directory.
create function private.p0_storage_write(bucket text, object_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  prefix text := split_part(object_name, '/', 1);
  tenant uuid;
begin
  if bucket not in ('product-images','products','banner-images','store-logos','seo','marketing','staff-photos','delivery-photos') then
    return true;
  end if;
  if bucket = 'delivery-photos' or auth.uid() is null then
    return false;
  end if;
  if bucket = 'products' and prefix = 'profiles' then
    return split_part(object_name, '/', 2) = auth.uid()::text and split_part(object_name, '/', 3) <> '';
  end if;
  if bucket = 'product-images' and prefix = 'tenants' then
    prefix := split_part(object_name, '/', 2);
    if prefix !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or split_part(object_name, '/', 3) = '' then
      return false;
    end if;
    return private.p0_store_role(prefix::uuid, array['OWNER','ADMIN']);
  end if;
  if prefix !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or split_part(object_name, '/', 2) = '' then
    return false;
  end if;
  if bucket = 'product-images' then
    select p.store_id into tenant from public.products p where p.id = prefix::uuid;
    if found then
      return private.p0_store_role(tenant, array['OWNER','ADMIN','SHIPPING_CATALOG','LYM_SALES']);
    end if;
    return false;
  end if;
  return exists (select 1 from public.stores s where s.id = prefix::uuid)
    and private.p0_store_role(prefix::uuid, array['OWNER','ADMIN']);
end;
$$;
revoke all on function private.p0_storage_write(text, text) from public, anon, authenticated;
grant execute on function private.p0_storage_write(text, text) to anon, authenticated;

create policy p0_storage_insert on storage.objects as restrictive for insert to anon, authenticated
  with check (private.p0_storage_write(bucket_id, name));
create policy p0_storage_update on storage.objects as restrictive for update to anon, authenticated
  using (private.p0_storage_write(bucket_id, name)) with check (private.p0_storage_write(bucket_id, name));
create policy p0_storage_delete on storage.objects as restrictive for delete to anon, authenticated
  using (private.p0_storage_write(bucket_id, name));
create policy p0_delivery_evidence_read on storage.objects as restrictive for select to anon, authenticated
  using (bucket_id <> 'delivery-photos');

drop policy if exists "aguila delivery photos select" on storage.objects;
drop policy if exists "aguila delivery photos insert" on storage.objects;
drop policy if exists "aguila delivery photos update" on storage.objects;
drop policy if exists "aguila delivery photos delete" on storage.objects;

commit;
