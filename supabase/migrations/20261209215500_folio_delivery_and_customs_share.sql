begin;

-- The mother's own invoices start with her existing Cuba delivery rules.
-- Preserve any rate already configured directly for her folios.
insert into public.folio_auto_charges(store_id, code, label, scope, municipality_id, cents, sort)
select s.id, w.concept_code, w.label, 'recipient', m.id, w.base_cents, w.sort
from public.stores s
join public.agency_wholesale_prices w on w.parent_store_id = s.id
left join lateral (
  select municipality.id from public.shipping_municipalities municipality
  join public.shipping_provinces province on province.id = municipality.province_id
  join public.shipping_countries country on country.id = province.country_id and country.code = 'CU'
  where municipality.store_id = s.id and municipality.is_active and municipality.name = w.municipality_name
  order by municipality.id limit 1
) m on true
where s.slug = 'wf-cago' and w.concept_type = 'charge' and w.unit = 'recipient'
  and w.active and w.base_cents > 0 and (w.municipality_name is null or m.id is not null)
  and not exists (
    select 1 from public.folio_auto_charges a where a.store_id = s.id and a.scope = 'recipient'
      and a.municipality_id is not distinct from m.id
  )
on conflict (store_id, code) do nothing;

create table private.folio_delivery_coverage (
  store_id uuid primary key references public.stores(id) on delete cascade,
  mode text not null check (mode in ('all','selected','off')),
  municipality_ids uuid[] not null default '{}',
  check ((mode = 'selected') = (cardinality(municipality_ids) > 0))
);
revoke all on private.folio_delivery_coverage from public, anon, authenticated;

insert into private.folio_delivery_coverage(store_id, mode, municipality_ids)
select s.id, 'selected', array_agg(m.id order by m.id)
from public.stores s
left join public.stores parent on parent.id = s.parent_store_id
join public.shipping_municipalities m on m.store_id = s.id and m.is_active
  and lower(btrim(m.name)) = 'isla de la juventud'
join public.shipping_provinces province on province.id = m.province_id
join public.shipping_countries country on country.id = province.country_id and country.code = 'CU'
where s.slug = 'wf-cago' or (s.slug = 'wfcargo1' and parent.slug = 'wf-cago')
group by s.id;

insert into private.folio_delivery_coverage(store_id, mode)
select s.id, 'all' from public.stores s
join public.stores parent on parent.id = s.parent_store_id
where s.slug = 'latino-pack' and parent.slug = 'wf-cago';

-- False skips delivery, true requires a positive rate, and null preserves
-- legacy agencies that charge only when they have a matching active rate.
create function private.folio_delivery_applies(p_store uuid, p_recipient uuid)
returns boolean language sql stable set search_path='' as $$
  select coalesce((
    select true from public.shipping_recipients r join public.shipping_countries c on c.id = r.country_id
    where r.id = p_recipient and r.store_id = p_store and c.code = 'CU'
  ), false) and (
    select case a.mode when 'off' then false when 'all' then true
      else coalesce(r.municipality_id = any(a.municipality_ids), false) end
    from private.folio_delivery_coverage a
    join public.shipping_recipients r on r.id = p_recipient and r.store_id = a.store_id
    where a.store_id = p_store
  );
$$;
revoke all on function private.folio_delivery_applies(uuid,uuid) from public, anon, authenticated;

create or replace function private.folio_recipient_delivery(p_store uuid, p_recipient uuid)
returns public.folio_auto_charges language sql stable security definer set search_path='' as $$
  select a.* from public.shipping_recipients r
  join public.shipping_countries c on c.id = r.country_id and c.code = 'CU'
  join public.folio_auto_charges a on a.store_id = p_store and a.scope = 'recipient' and a.active and a.cents > 0
    and (a.municipality_id = r.municipality_id or a.municipality_id is null)
    and (a.parent_code is not null or not exists (select 1 from private.store_parent_links l where l.child_store_id = p_store))
  where r.id = p_recipient and r.store_id = p_store
    and private.folio_delivery_applies(p_store, p_recipient) is distinct from false
  order by (a.municipality_id is null), a.sort, a.code
  limit 1;
$$;

create function public.save_folio_auto_charges_with_coverage(
  p_store uuid, p_items jsonb, p_mode text, p_municipalities uuid[]
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  selected_ids uuid[] := coalesce(p_municipalities, '{}');
begin
  if not (private.can_access_luxury_folios(p_store) and private.is_store_owner_admin(p_store)) then
    raise exception 'Solo un administrador puede cambiar los cargos automáticos.' using errcode = '42501';
  end if;
  if p_mode is not null then
    if p_mode not in ('all','selected','off') then raise exception 'Selecciona cuándo se aplica el delivery.'; end if;
    if p_mode <> 'selected' then selected_ids := '{}'; end if;
    if p_mode = 'selected' and (cardinality(selected_ids) = 0 or exists (
      select 1 from unnest(selected_ids) selected(id)
      where not exists (
        select 1 from public.shipping_municipalities m
        join public.shipping_provinces p on p.id = m.province_id
        join public.shipping_countries c on c.id = p.country_id and c.code = 'CU'
        where m.id = selected.id and m.is_active and m.store_id = p_store
      )
    )) then raise exception 'Elige al menos un municipio de Cuba de esta agencia.'; end if;

    insert into private.folio_delivery_coverage(store_id, mode, municipality_ids)
      values (p_store, p_mode, selected_ids)
      on conflict (store_id) do update set mode = excluded.mode, municipality_ids = excluded.municipality_ids;
  end if;
  return public.save_folio_auto_charges(p_store, p_items);
end;
$$;
revoke all on function public.save_folio_auto_charges_with_coverage(uuid,jsonb,text,uuid[]) from public, anon;
grant execute on function public.save_folio_auto_charges_with_coverage(uuid,jsonb,text,uuid[]) to authenticated;

create function private.folio_catalog_customs_share(p_store uuid, p_line jsonb, p_lines jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  selection jsonb := p_line->'pendingCustomsCatalog';
  catalog_article text := selection->>'article';
  quantity numeric := (selection->>'quantity')::numeric;
  catalog_mode text := selection->>'mode';
  parent_id uuid;
  parent_slug text;
  recipient_country_id uuid;
  country_code text;
  shipment jsonb;
  actual_mode text;
  parent_price jsonb;
  own_price jsonb;
  minimum_cents integer;
begin
  if catalog_article is null or length(catalog_article) not between 1 and 200
      or quantity is null or quantity not between 0.01 and 999 or quantity <> round(quantity, 2) then
    raise exception 'Selecciona de nuevo el artículo y la cantidad del catálogo de aranceles.';
  end if;

  select p.id, p.slug into parent_id, parent_slug
    from public.stores s join public.stores p on p.id = s.parent_store_id where s.id = p_store;
  if parent_id is null then return jsonb_build_object('customsCatalog', selection); end if;

  select r.country_id, c.code into recipient_country_id, country_code
    from public.shipping_recipients r join public.shipping_countries c on c.id = r.country_id
    where r.store_id = p_store and r.id = (p_line->>'recipientId')::uuid;
  select item into shipment from jsonb_array_elements(p_lines) item
    where item->>'kind' = 'shipment' and nullif(p_line->>'groupId', '') is not null
      and item->>'groupId' = p_line->>'groupId' and item->>'recipientId' = p_line->>'recipientId'
    limit 1;
  if shipment is null then raise exception 'Vincula el arancel de catálogo a un envío del destinatario.'; end if;

  if parent_slug = 'wf-cago' and country_code = 'CU' then
    actual_mode := shipment->>'customsTransportMode';
    if actual_mode is null then
      select r.transport_mode into actual_mode from public.shipping_rates r
        where r.store_id = p_store and r.service_type_id = (shipment->>'serviceId')::uuid
          and r.country_id = recipient_country_id and r.is_active and r.scope_type = 'country'
        order by r.priority, r.id limit 1;
    end if;
    if catalog_mode is null or catalog_mode not in ('air','sea','express') or catalog_mode is distinct from actual_mode
        or not exists (select 1 from private.wf_customs_reference r where r.article = catalog_article) then
      raise exception 'Selecciona el arancel del catálogo para la modalidad de este envío.';
    end if;
    parent_price := private.wf_customs_price(parent_id, catalog_article, catalog_mode);
    select case when o.restricted then to_jsonb('restricted'::text) else to_jsonb(o.amount_cents) end into own_price
      from public.shipping_customs_mode_overrides o where o.store_id = p_store and o.article = catalog_article and o.mode = catalog_mode;
  else
    if catalog_mode is not null or length(catalog_article) > 32 or quantity <> 1 then
      raise exception 'Selecciona el arancel del catálogo correspondiente al destino.';
    end if;
    select to_jsonb(r.amount_cents) into parent_price from public.shipping_customs_catalog_rates r
      where r.store_id = parent_id and r.article_id = catalog_article;
    select to_jsonb(r.amount_cents) into own_price from public.shipping_customs_catalog_rates r
      where r.store_id = p_store and r.article_id = catalog_article;
  end if;

  if parent_price = '"restricted"'::jsonb or own_price = '"restricted"'::jsonb then
    raise exception 'Este arancel está restringido para la modalidad del envío.';
  end if;
  minimum_cents := greatest(
    case when jsonb_typeof(parent_price) = 'number' then parent_price::integer end,
    case when jsonb_typeof(own_price) = 'number' then own_price::integer end
  );
  if (p_line->>'cents')::bigint < round(quantity * minimum_cents) then
    raise exception 'El arancel no puede ser menor al precio configurado para esta agencia.';
  end if;
  return jsonb_build_object('customsCatalog', selection) ||
    case when jsonb_typeof(parent_price) = 'number' then jsonb_build_object(
      'parentUnitCents', parent_price::integer,
      'parentCents', round(quantity * parent_price::integer)::bigint
    ) else '{}'::jsonb end;
end;
$$;
revoke all on function private.folio_catalog_customs_share(uuid,jsonb,jsonb) from public, anon, authenticated;

create function pg_temp.patch_folio_delivery_customs(definition text, old_fragment text, new_fragment text)
returns text language plpgsql as $$
begin
  if strpos(definition, old_fragment) = 0
    or strpos(substr(definition, strpos(definition, old_fragment) + 1), old_fragment) > 0 then
    raise exception 'No coincide el flujo esperado de facturación para %', old_fragment;
  end if;
  return replace(definition, old_fragment, new_fragment);
end;
$$;

do $$
declare
  definition text := pg_get_functiondef('private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
begin
  definition := pg_temp.patch_folio_delivery_customs(definition,
    $old$  auto_recipient uuid;$old$,
    $new$  auto_recipient uuid;
  catalog_line record;$new$);
  -- Write the snapshot after the shipment branch finishes building its detail.
  definition := pg_temp.patch_folio_delivery_customs(definition,
    $old$      'productId', line->>'productId', 'groupId', line->>'groupId',$old$,
    $new$      'productId', line->>'productId', 'groupId', line->>'groupId',
      'customsTransportMode', case when line->>'kind' = 'shipment' then rate.transport_mode end,$new$);
  definition := pg_temp.patch_folio_delivery_customs(definition,
    $old$        description := 'Aduana · ' || description;$old$,
    $new$        description := 'Aduana · ' || description;
        if line->'customsCatalog' is not null and line->'customsCatalog' <> 'null'::jsonb then
          detail := detail || jsonb_build_object('pendingCustomsCatalog', line->'customsCatalog');
        end if;$new$);
  definition := pg_temp.patch_folio_delivery_customs(definition,
    $old$  -- Facturas nuevas: un delivery por destinatario en Cuba con envíos y cada cargo por factura una vez.$old$,
    $new$  for catalog_line in select value as item, ordinality - 1 as idx
    from jsonb_array_elements(canonical) with ordinality where value ? 'pendingCustomsCatalog'
  loop
    canonical := jsonb_set(canonical, array[catalog_line.idx::text],
      (catalog_line.item - 'pendingCustomsCatalog') || private.folio_catalog_customs_share(p_store, catalog_line.item, canonical));
  end loop;

  -- Facturas nuevas: un delivery por destinatario en Cuba con envíos y cada cargo por factura una vez.$new$);
  definition := pg_temp.patch_folio_delivery_customs(definition,
    $old$      if (private.folio_recipient_delivery(p_store, auto_recipient)).id is not null and (select count(*) from jsonb_array_elements(canonical) item$old$,
    $new$      auto_charge := private.folio_recipient_delivery(p_store, auto_recipient);
      if auto_charge.id is null and private.folio_delivery_applies(p_store, auto_recipient) is true then
        raise exception 'Configura un delivery positivo para el municipio del destinatario o para el resto de municipios antes de emitir.';
      end if;
      if auto_charge.id is not null and (select count(*) from jsonb_array_elements(canonical) item$new$);
  execute definition;

  definition := pg_get_functiondef('public.get_folio_auto_charges(uuid)'::regprocedure);
  execute pg_temp.patch_folio_delivery_customs(definition,
    $old$    'canEdit', private.is_store_owner_admin(p_store),$old$,
    $new$    'canEdit', private.is_store_owner_admin(p_store),
    'deliveryCoverage', (select jsonb_build_object('mode', c.mode, 'municipalityIds', to_jsonb(c.municipality_ids))
      from private.folio_delivery_coverage c where c.store_id = p_store),$new$);
end;
$$;

drop function pg_temp.patch_folio_delivery_customs(text,text,text);
commit;
