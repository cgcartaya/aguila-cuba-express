begin;

do $migration$
declare
  definition text := replace(
    pg_get_functiondef('public.save_shipping_recipient_v2(uuid,uuid,uuid,text,text,text,text,uuid,uuid,uuid,uuid,text,text,text,boolean)'::regprocedure),
    chr(13), ''
  );
  marker constant text := $old$  end if;

  if v_recipient.id is null then$old$;
begin
  if strpos(definition, marker) = 0 then
    raise exception 'No se encontró el bloque de guardado del destinatario.';
  end if;

  -- Las búsquedas por coincidencia para un destinatario nuevo siguen reutilizando
  -- el contacto sin sobrescribir sus datos. Solo se actualiza al editar por ID.
  execute replace(definition, marker, $new$  end if;

  if p_recipient_id is not null then
    if v_recipient.id is null or not exists (
      select 1 from public.shipping_customer_recipients
      where store_id = p_store_id and customer_id = p_customer_id and recipient_id = p_recipient_id
    ) then
      raise exception 'El destinatario no está vinculado a este cliente.' using errcode = '42501';
    end if;

    if row(p_country_id,p_province_id,p_municipality_id,p_shipping_location_id)
      is distinct from row(v_recipient.country_id,v_recipient.province_id,v_recipient.municipality_id,v_recipient.shipping_location_id)
      and (
        (p_country_id is not null and not exists (select 1 from public.shipping_countries
          where id = p_country_id and store_id = p_store_id))
        or (p_province_id is not null and not exists (select 1 from public.shipping_provinces
          where id = p_province_id and store_id = p_store_id and country_id = p_country_id))
        or (p_municipality_id is not null and not exists (select 1 from public.shipping_municipalities
          where id = p_municipality_id and store_id = p_store_id and province_id = p_province_id))
        or (p_shipping_location_id is not null and not exists (select 1 from public.shipping_locations
          where id = p_shipping_location_id and store_id = p_store_id and municipality_id = p_municipality_id))
      ) then
      raise exception 'La ubicación seleccionada no pertenece a esta tienda o no coincide con el destino.';
    end if;

    update public.shipping_recipients set
      name = btrim(p_name), phone = v_phone, normalized_phone = v_phone,
      address = btrim(p_address), identity_card = nullif(btrim(p_identity_card), ''),
      country_id = p_country_id, province_id = p_province_id, municipality_id = p_municipality_id,
      shipping_location_id = p_shipping_location_id, legacy_location = nullif(btrim(p_legacy_location), ''),
      notes = nullif(btrim(p_notes), ''), updated_at = now()
      where id = p_recipient_id and store_id = p_store_id
      returning * into strict v_recipient;
  end if;

  if v_recipient.id is null then$new$);
end;
$migration$;

commit;
