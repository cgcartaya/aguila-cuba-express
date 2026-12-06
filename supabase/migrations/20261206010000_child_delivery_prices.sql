-- Agencias hijas: el precio del delivery (cargos heredados de la principal) se pone en
-- "Precios de mi agencia principal", junto a las tarifas. Cargos automáticos queda para los propios.
begin;

create or replace function public.get_my_agency_prices(p_child uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  parent public.stores;
begin
  if not public.has_store_access(p_child) then raise exception 'No tienes acceso a esta agencia.' using errcode = '42501'; end if;
  select p.* into parent from public.stores c join public.stores p on p.id = c.parent_store_id where c.id = p_child;
  if not found then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object(
    'linked', true,
    'parentName', parent.name,
    'canEdit', private.is_store_owner_admin(p_child),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', w.concept_type, 'code', w.concept_code, 'label', w.label, 'unit', w.unit,
        'municipalityName', w.municipality_name,
        'parentCents', coalesce(o.cents, w.base_cents),
        'saleCents', case
          when w.concept_type = 'service' then (
            select min(private.rate_sale_cents(r, st.billing_mode)) from public.shipping_rates r
            join public.shipping_service_types st on st.id = r.service_type_id
            where r.store_id = p_child and st.code = w.concept_code and r.is_active)
          when w.concept_type = 'charge' then (
            select a.cents from public.folio_auto_charges a where a.store_id = p_child and a.parent_code = w.concept_code)
          end
      ) order by w.concept_type desc, w.sort, w.label)
      from public.agency_wholesale_prices w
      left join public.agency_wholesale_overrides o on o.child_store_id = p_child
        and o.concept_type = w.concept_type and o.concept_code = w.concept_code
      where w.parent_store_id = parent.id and w.active
    ), '[]'::jsonb)
  );
end;
$$;

-- La hija cambia su precio de un cargo heredado (p. ej. el delivery); nunca por debajo de la principal.
create or replace function public.set_my_agency_charge_price(p_child uuid, p_code text, p_cents integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  minimum integer;
begin
  if not private.is_store_owner_admin(p_child) then
    raise exception 'Solo el dueño o un administrador cambia los precios de la agencia.' using errcode = '42501';
  end if;
  if p_cents is null or p_cents < 0 or p_cents > 10000000 then raise exception 'Precio no válido.'; end if;
  minimum := private.effective_wholesale_cents(p_child, 'charge', p_code);
  if minimum is null then raise exception 'Ese cargo ya no está en la lista de tu agencia principal.'; end if;
  if p_cents < minimum then
    raise exception '%', format('No puedes cobrar por debajo del precio de tu agencia principal ($%s).',
      to_char(minimum / 100.0, 'FM999999990.00')) using errcode = '23514';
  end if;
  perform private.sync_child_agency_prices(p_child);
  update public.folio_auto_charges set cents = p_cents, updated_at = now(), updated_by = auth.uid()
    where store_id = p_child and parent_code = p_code;
  if not found then raise exception 'No se encontró el cargo.'; end if;
  return public.get_my_agency_prices(p_child);
end;
$$;
revoke all on function public.set_my_agency_charge_price(uuid, text, integer) from public, anon;
grant execute on function public.set_my_agency_charge_price(uuid, text, integer) to authenticated;

commit;
