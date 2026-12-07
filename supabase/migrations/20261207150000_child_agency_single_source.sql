-- Agencias hijas · una sola fuente para lo que le toca a la agencia principal y sin huecos.
--
-- Fase 1 · La parte de la principal sale SOLO de cada renglón de la factura (parentCents) y se paga
--   SOLO en el estado de cuenta (parent_child_payments):
--   * Las facturas de una hija ya no generan costos a proveedor para el proveedor vinculado a su
--     principal, y no se pueden registrar a mano (evita un segundo libro de pagos).
--   * Finanzas de la hija suma la parte de la principal (envíos, delivery y cargos) como costo, los
--     pagos del estado de cuenta como pagos y su saldo como cuenta por pagar.
-- Fase 3 · Todo lo que envía una hija lo envía su principal:
--   * Una hija solo puede tener activos los servicios que están en la lista de precios para agencias
--     de su principal; un envío con otro servicio no se puede facturar.
--   * El delivery por destinatario de una hija es siempre uno heredado de su principal.
--   * Los cargos de la lista de la principal no pueden repetir nombre.
begin;

create function pg_temp.replace_sql(p_function regprocedure, p_before text, p_after text)
returns void language plpgsql as $$
declare
  definition text := pg_get_functiondef(p_function);
begin
  if p_before = '' or position(p_before in definition) = 0 then
    raise exception 'No se encontró el fragmento esperado de %', p_function;
  end if;
  if position(p_before in substr(definition, position(p_before in definition) + 1)) > 0 then
    raise exception 'El fragmento de % aparece más de una vez', p_function;
  end if;
  execute replace(definition, p_before, p_after);
end;
$$;

-- ¿Este proveedor de Facturación es la agencia principal de esta tienda?
create or replace function private.is_parent_linked_provider(p_store uuid, p_option uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from private.store_parent_links l
    join public.luxury_folio_options o on o.store_id = l.child_store_id and o.id = p_option
    where l.child_store_id = p_store and (o.directory_provider_id = l.provider_id or o.id = l.provider_id)
  );
$$;
revoke all on function private.is_parent_linked_provider(uuid, uuid) from public, anon, authenticated;

-- ---------- Fase 1 ----------
-- 1. La factura de una hija no crea costos a proveedor (la parte de la principal va en el renglón).
select pg_temp.replace_sql(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$      if is_wf and nullif(line->>'providerId','') is not null then$old$,
  $new$      if is_wf and nullif(line->>'providerId','') is not null
        and not exists (select 1 from private.store_parent_links where child_store_id = p_store) then$new$
);

-- 2. Ni a mano: lo de la principal se paga en el estado de cuenta.
create or replace function private.guard_parent_supplier_cost()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if private.is_parent_linked_provider(new.store_id, new.provider_id) then
    raise exception 'Lo que le toca a tu agencia principal se calcula solo en cada factura y se paga en su estado de cuenta.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_parent_supplier_cost() from public, anon, authenticated;
create trigger guard_parent_supplier_cost before insert or update of provider_id, cents on public.luxury_folio_supplier_costs
  for each row execute function private.guard_parent_supplier_cost();

-- 3. Costos ya creados con el proveedor vinculado (sin pagos) salen: su parte ya está en el renglón.
delete from public.luxury_folio_supplier_costs c
where private.is_parent_linked_provider(c.store_id, c.provider_id)
  and not exists (select 1 from public.luxury_folio_supplier_payments p
    where p.store_id = c.store_id and p.folio_id = c.folio_id and p.line_key = c.line_key);

-- 4. Finanzas de la hija con la parte de la principal.
alter function public.get_luxury_finance_report(uuid, date, date) rename to luxury_finance_report_base;
alter function public.luxury_finance_report_base(uuid, date, date) set schema private;
revoke all on function private.luxury_finance_report_base(uuid, date, date) from public, anon, authenticated;

create function public.get_luxury_finance_report(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  report jsonb := private.luxury_finance_report_base(p_store, p_from, p_until);
  link private.store_parent_links;
  parent_name text;
  period_charges bigint;
  period_payments bigint;
  gift_shipments bigint;
  all_charges bigint;
  all_payments bigint;
  balance bigint;
  parent_lines jsonb;
begin
  select l.* into link from private.store_parent_links l
    join public.stores c on c.id = l.child_store_id and c.parent_store_id = l.parent_store_id
    where l.child_store_id = p_store;
  if not found then return report; end if;
  select name into parent_name from public.stores where id = link.parent_store_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'service', case when l->>'kind' = 'shipment' then l->>'description' else l->>'kind' end,
      'gift', coalesce((l->>'gift')::boolean, false), 'cents', (l->>'parentCents')::bigint)), '[]'::jsonb)
    into parent_lines
    from public.luxury_service_folios f cross join lateral jsonb_array_elements(f.lines) l
    where f.store_id = p_store and f.billing_parent_store_id = link.parent_store_id and not f.is_test
      and f.cancelled_at is null and l ? 'parentCents'
      and (p_from is null or f.issued_on >= p_from) and (p_until is null or f.issued_on <= p_until);

  select coalesce(sum(cents), 0), coalesce(sum(cents) filter (where gift), 0) into period_charges, gift_shipments
    from jsonb_to_recordset(parent_lines) as x(service text, gift boolean, cents bigint);
  select coalesce(sum(cents), 0) into period_payments from private.parent_child_payments
    where parent_store_id = link.parent_store_id and child_store_id = p_store and voided_at is null
      and (p_from is null or received_on >= p_from) and (p_until is null or received_on <= p_until);
  select coalesce(sum(parent_cents), 0) into all_charges from private.parent_child_charges(link.parent_store_id, p_store);
  select coalesce(sum(cents), 0) into all_payments from private.parent_child_payments
    where parent_store_id = link.parent_store_id and child_store_id = p_store and voided_at is null;
  balance := all_charges - all_payments;

  report := report || jsonb_build_object(
    'parentName', parent_name,
    'parentCosts', period_charges,
    'parentPaid', period_payments,
    'parentDue', balance,
    'supplierCosts', (report->>'supplierCosts')::bigint + period_charges,
    'supplierPaid', (report->>'supplierPaid')::bigint + period_payments,
    'supplierDue', (report->>'supplierDue')::bigint + greatest(balance, 0),
    'giftCosts', coalesce((report->>'giftCosts')::bigint, 0) + gift_shipments,
    'giftBreakdown', coalesce(report->'giftBreakdown', '{}'::jsonb) || jsonb_build_object('shipment',
      coalesce((report->'giftBreakdown'->>'shipment')::bigint, 0) + gift_shipments),
    'providers', (select coalesce(jsonb_agg(p order by (p->>'due')::bigint desc, p->>'provider'), '[]'::jsonb) from (
        select p from jsonb_array_elements(report->'providers') p
        union all
        select jsonb_build_object('provider_id', link.provider_id, 'provider', parent_name || ' · agencia principal',
          'cents', all_charges, 'paid', all_payments, 'due', balance, 'parentAgency', true)
        where balance > 0) x),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('service', service, 'billed', billed, 'costs', costs)
        order by billed desc, service), '[]'::jsonb) from (
        select service, sum(billed) billed, sum(costs) costs from (
          select s->>'service' service, (s->>'billed')::bigint billed, (s->>'costs')::bigint costs
            from jsonb_array_elements(report->'services') s
          union all select service, 0, cents from jsonb_to_recordset(parent_lines) as x(service text, gift boolean, cents bigint)
        ) u group by service) g),
    'monthly', (select coalesce(jsonb_agg(jsonb_build_object('month', month, 'billed', billed, 'received', received,
        'supplier_paid', supplier_paid, 'expenses', expenses, 'gifts', gifts,
        'new_customers', new_customers, 'returning_customers', returning_customers) order by month desc), '[]'::jsonb) from (
        select month, sum(billed) billed, sum(received) received, sum(supplier_paid) supplier_paid, sum(expenses) expenses,
          sum(gifts) gifts, sum(new_customers) new_customers, sum(returning_customers) returning_customers from (
          select m->>'month' as month, (m->>'billed')::bigint billed, (m->>'received')::bigint received,
            (m->>'supplier_paid')::bigint supplier_paid, (m->>'expenses')::bigint expenses,
            coalesce((m->>'gifts')::bigint, 0) gifts, (m->>'new_customers')::bigint new_customers,
            (m->>'returning_customers')::bigint returning_customers
            from jsonb_array_elements(report->'monthly') m
          union all
          select to_char(received_on, 'YYYY-MM'), 0, 0, cents, 0, 0, 0, 0 from private.parent_child_payments
            where parent_store_id = link.parent_store_id and child_store_id = p_store and voided_at is null
              and (p_from is null or received_on >= p_from) and (p_until is null or received_on <= p_until)
        ) u group by month) g)
  );
  return report;
end;
$$;
revoke all on function public.get_luxury_finance_report(uuid, date, date) from public, anon;
grant execute on function public.get_luxury_finance_report(uuid, date, date) to authenticated;

-- 5. "Envíos facturados por proveedor": en una hija, todo va a su principal.
alter function public.get_wf_shipping_folio_finances(uuid, date, date) rename to wf_shipping_folio_finances_base;
alter function public.wf_shipping_folio_finances_base(uuid, date, date) set schema private;
revoke all on function private.wf_shipping_folio_finances_base(uuid, date, date) from public, anon, authenticated;

create function public.get_wf_shipping_folio_finances(p_store uuid, p_from date, p_until date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  base jsonb := private.wf_shipping_folio_finances_base(p_store, p_from, p_until);
  link private.store_parent_links;
begin
  select l.* into link from private.store_parent_links l
    join public.stores c on c.id = l.child_store_id and c.parent_store_id = l.parent_store_id
    where l.child_store_id = p_store;
  if not found then return base; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'provider_id', link.provider_id,
      'provider', (select name from public.stores where id = link.parent_store_id) || ' · agencia principal',
      'billed', billed, 'costs', costs, 'paid', null, 'due', null, 'pending', pending, 'parentAgency', true))
    from (
      select sum((l->>'cents')::bigint) billed, coalesce(sum((l->>'parentCents')::bigint), 0) costs,
        count(*) filter (where not l ? 'parentCents') pending
      from public.luxury_service_folios f cross join lateral jsonb_array_elements(f.lines) l
      where f.store_id = p_store and not f.is_test and f.cancelled_at is null and l->>'kind' = 'shipment'
        and (p_from is null or f.issued_on >= p_from) and (p_until is null or f.issued_on <= p_until)
      having count(*) > 0
    ) t), '[]'::jsonb);
end;
$$;
revoke all on function public.get_wf_shipping_folio_finances(uuid, date, date) from public, anon;
grant execute on function public.get_wf_shipping_folio_finances(uuid, date, date) to authenticated;

-- ---------- Fase 3 ----------
-- 6. Un envío de una hija debe ser un servicio de la lista de su principal.
select pg_temp.replace_sql(
  'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)',
  $old$        if parent_unit is not null then
          detail := detail || jsonb_build_object('parentUnitCents', parent_unit, 'parentCents', round(units * parent_unit)::bigint);
        end if;$old$,
  $new$        if parent_unit is null then
          raise exception 'Ese servicio no está en la lista de precios de tu agencia principal.' using errcode = '23514';
        end if;
        detail := detail || jsonb_build_object('parentUnitCents', parent_unit, 'parentCents', round(units * parent_unit)::bigint);$new$
);

-- 7. La hija no activa ni crea servicios fuera de la lista de su principal.
create or replace function private.guard_child_service_type()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  parent_name text;
begin
  if current_setting('perla.parent_link_write', true) = 'on' or not new.is_active or lower(coalesce(new.code, '')) = 'money' then
    return new;
  end if;
  select p.name into parent_name from private.store_parent_links l join public.stores p on p.id = l.parent_store_id
    where l.child_store_id = new.store_id;
  if parent_name is not null and private.effective_wholesale_cents(new.store_id, 'service', new.code) is null then
    raise exception '%', format('Tu agencia solo puede usar los servicios de %s. Pídele que lo agregue a su lista de precios para agencias.', parent_name)
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_child_service_type() from public, anon, authenticated;
create trigger guard_child_service_type before insert or update of is_active, code on public.shipping_service_types
  for each row execute function private.guard_child_service_type();

-- 8. El delivery por destinatario de una hija siempre es uno heredado de su principal.
create or replace function private.folio_recipient_delivery(p_store uuid, p_recipient uuid)
returns public.folio_auto_charges language sql stable security definer set search_path='' as $$
  select a.* from public.shipping_recipients r
  join public.shipping_countries c on c.id = r.country_id and c.code = 'CU'
  join public.folio_auto_charges a on a.store_id = p_store and a.scope = 'recipient' and a.active and a.cents > 0
    and (a.municipality_id = r.municipality_id or a.municipality_id is null)
    and (a.parent_code is not null or not exists (select 1 from private.store_parent_links l where l.child_store_id = p_store))
  where r.id = p_recipient and r.store_id = p_store
  order by (a.municipality_id is null), a.sort, a.code
  limit 1;
$$;
revoke all on function private.folio_recipient_delivery(uuid, uuid) from public, anon, authenticated;

create or replace function private.guard_folio_auto_charge()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  minimum integer;
begin
  if current_setting('perla.parent_link_write', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.parent_code is not null and exists (select 1 from private.store_parent_links where child_store_id = old.store_id) then
      raise exception 'Este cargo lo fija tu agencia principal y no se puede quitar.';
    end if;
    return old;
  end if;
  if new.parent_code is null and new.scope = 'recipient' and new.active
    and exists (select 1 from private.store_parent_links where child_store_id = new.store_id) then
    raise exception 'El delivery lo fija tu agencia principal. Ajusta su precio en "Precios de mi agencia principal".'
      using errcode = '23514';
  end if;
  if new.parent_code is not null then
    minimum := private.effective_wholesale_cents(new.store_id, 'charge', new.parent_code);
    if minimum is not null then
      if not new.active then raise exception '%', format('%s lo fija tu agencia principal y no se puede desactivar.', new.label); end if;
      if new.cents < minimum then
        raise exception '%', format('No puedes cobrar %s por debajo del precio de tu agencia principal ($%s).', new.label,
          to_char(minimum / 100.0, 'FM999999990.00')) using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_folio_auto_charge() from public, anon, authenticated;

-- 9. Sincronización: lo que la principal quita deja de usarse en la hija.
select pg_temp.replace_sql(
  'private.sync_child_agency_prices(uuid)',
  $old$  update public.folio_auto_charges a set parent_code = null, updated_at = now()
    where a.store_id = p_child and a.parent_code is not null and not exists ($old$,
  $new$  update public.folio_auto_charges a set parent_code = null, updated_at = now(),
      active = case when a.scope = 'recipient' then false else a.active end
    where a.store_id = p_child and a.parent_code is not null and not exists ($new$
);
select pg_temp.replace_sql(
  'private.sync_child_agency_prices(uuid)',
  $old$  perform set_config('perla.parent_link_write', 'off', true);
end;$old$,
  $new$  update public.shipping_service_types st set is_active = false
    where st.store_id = p_child and st.is_active and lower(coalesce(st.code, '')) <> 'money'
      and private.effective_wholesale_cents(p_child, 'service', st.code) is null;

  perform set_config('perla.parent_link_write', 'off', true);
end;$new$
);

-- 10. Cargos de la lista de la principal con nombre único (el cliente ve ese nombre en su factura).
update public.agency_wholesale_prices w set label = 'Delivery Isla de la Juventud', updated_at = now()
  where w.concept_type = 'charge' and w.municipality_name is not null
    and lower(btrim(w.municipality_name)) = 'isla de la juventud' and lower(btrim(w.label)) = 'delivery';
create unique index if not exists agency_wholesale_charge_label_key
  on public.agency_wholesale_prices (parent_store_id, lower(btrim(label))) where concept_type = 'charge';

-- Las hijas quedan al día con todo lo anterior.
do $$
declare child uuid;
begin
  for child in select child_store_id from private.store_parent_links loop
    perform private.sync_child_agency_prices(child);
  end loop;
end $$;

drop function pg_temp.replace_sql(regprocedure, text, text);

commit;
