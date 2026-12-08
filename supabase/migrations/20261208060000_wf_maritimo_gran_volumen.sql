-- WF Cargo · "Marítimo gran volumen" a $1.85/lb.
-- Equipos y paquetes grandes (refrigeradores, neveras, lavadoras, muebles grandes,
-- televisores de 70" o más) van siempre por barco a este precio por libra.
-- Es un servicio más de WF (como Marítimo): se elige por bulto en Facturación,
-- los aranceles se siguen agregando aparte en la factura (modalidad marítima, por
-- la tarifa "sea") y entra en la lista de precios para agencias con base $1.85,
-- así que las agencias hijas lo reciben y no pueden venderlo por debajo.
begin;

do $$
declare
  wf uuid;
  cuba uuid;
  service_id uuid;
  base_rate public.shipping_rates;
  child uuid;
begin
  select id into wf from public.stores where slug = 'wf-cago';
  if wf is null then raise exception 'No existe la tienda wf-cago'; end if;

  select id into cuba from public.shipping_countries where store_id = wf and code = 'CU';
  if cuba is null then raise exception 'WF no tiene Cuba como país de envío'; end if;

  -- Toma de referencia la tarifa marítima actual (días estimados, prioridad).
  select r.* into base_rate from public.shipping_rates r
    join public.shipping_service_types st on st.id = r.service_type_id
    where r.store_id = wf and st.code = 'maritimo' and r.country_id = cuba and r.is_active
    order by r.priority, r.id limit 1;

  insert into public.shipping_service_types (store_id, name, code, billing_mode, is_active, sort_order)
    values (wf, 'Marítimo gran volumen', 'maritimo-gran-volumen', 'per_lb', true, 0)
    on conflict (store_id, code) do nothing;
  select id into service_id from public.shipping_service_types where store_id = wf and code = 'maritimo-gran-volumen';

  if not exists (select 1 from public.shipping_rates where store_id = wf and service_type_id = service_id) then
    insert into public.shipping_rates (store_id, service_type_id, scope_type, country_id, transport_mode,
        rate_per_lb, fixed_fee, minimum_weight_lb, minimum_charge, is_active, priority,
        estimated_days_min, estimated_days_max)
      values (wf, service_id, 'country', cuba, 'sea', 1.85, 0, 0, 0, true,
        coalesce(base_rate.priority, 100), base_rate.estimated_days_min, base_rate.estimated_days_max);
  end if;

  insert into public.agency_wholesale_prices (parent_store_id, concept_type, concept_code, label, unit, base_cents, active, sort)
    values (wf, 'service', 'maritimo-gran-volumen', 'Marítimo gran volumen', 'lb', 185, true, 0)
    on conflict (parent_store_id, concept_type, concept_code) do update
      set base_cents = excluded.base_cents, active = true, label = excluded.label, updated_at = now();

  -- Las agencias hijas reciben el servicio (a $1.85 hasta que pongan su precio).
  for child in select child_store_id from private.store_parent_links where parent_store_id = wf loop
    perform private.sync_child_agency_prices(child);
  end loop;
end $$;

commit;
