-- Facturación de Luxury: teléfonos/tablets/laptops como categoría independiente,
-- peso obligatorio de cada caja dorada, obsequio de un envío completo o de un monto
-- del envío, y Finanzas con las notas de crédito/débito de las liquidaciones y los
-- obsequios como gasto del mes sin contarlos dos veces.
-- Requiere 20261203190000_folio_supplier_settlements.sql.

begin;

-- ---------------------------------------------------------------------------
-- 6. Facturación: teléfonos/tablets/laptops, peso de cajas y obsequios
-- ---------------------------------------------------------------------------
do $patch$
declare
  definition text := pg_get_functiondef(
    'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
  marker text;
begin
  marker := $m$    if line->>'kind' = 'shipment' then
      select * into service from public.shipping_service_types$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró el bloque de envíos.'; end if;
  definition := replace(definition, marker, $n$    if line->>'kind' = 'shipment' and line ? 'electronicsType' then
      -- Teléfonos, tablets y laptops: bulto independiente, con peso y tarifa arancelaria.
      if is_wf then raise exception 'Esta categoría solo está disponible en la facturación de Luxury.'; end if;
      if line->>'electronicsType' not in ('phone','tablet','laptop') then raise exception 'Tipo de equipo inválido.'; end if;
      units := 1;
      unit := 'unidad';
      price := (line->>'unitPrice')::numeric;
      box_weight := (line->>'boxWeightLb')::numeric;
      if box_weight is null or box_weight not between 0.01 and 200 or box_weight <> round(box_weight, 2)
        then raise exception 'Indica el peso del equipo en libras.'; end if;
      description := case line->>'electronicsType' when 'phone' then 'TELÉFONO CELULAR' when 'tablet' then 'TABLET' else 'LAPTOP' end
        || coalesce(' · ' || nullif(left(btrim(line->>'notes'), 80), ''), '');
      detail := jsonb_strip_nulls(jsonb_build_object(
        'guide', nullif(left(btrim(line->>'guide'), 80), ''),
        'hbl', nullif(left(btrim(line->>'hbl'), 80), ''),
        'boxWeightLb', box_weight, 'cargoType', 'electronics', 'electronicsType', line->>'electronicsType'));
    elsif line->>'kind' = 'shipment' then
      select * into service from public.shipping_service_types$n$);

  marker := $m$      ) then raise exception 'Registra el peso de cada caja dorada por separado.'; end if;$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró la validación de cajas.'; end if;
  definition := replace(definition, marker, marker || $n$
      if not is_wf and service.billing_mode = 'fixed' and box_weight is null then
        raise exception 'Indica el peso real de cada caja dorada.';
      end if;$n$);
  execute definition;

  definition := pg_get_functiondef('private.luxury_folio_adjust_line(jsonb,jsonb)'::regprocedure);
  marker := $m$  if gift then
    if kind <> 'product'$m$;
  if position(marker in definition) = 0 then raise exception 'luxury_folio_adjust_line: no se encontró el bloque de obsequios.'; end if;
  definition := replace(definition, marker, $n$  if gift then
    -- Envío obsequiado: no se cobra al cliente; su costo es lo que se paga al proveedor.
    if kind = 'shipment' and fixed = 0 and bps = 0 and cost is null then
      return p_line || jsonb_build_object('gift', true, 'grossCents', gross, 'cents', 0);
    end if;
    if kind <> 'product'$n$);
  marker := $m$    return p_line || jsonb_strip_nulls(jsonb_build_object('grossCents',gross,'cents',gross-cents,
      'discountCents',cents,'discountFixedCents',nullif(fixed,0),'discountBps',nullif(bps,0)));$m$;
  if position(marker in definition) = 0 then raise exception 'luxury_folio_adjust_line: no se encontró el bloque de descuentos.'; end if;
  definition := replace(definition, marker, $n$    return p_line || jsonb_strip_nulls(jsonb_build_object('grossCents',gross,'cents',gross-cents,
      'discountCents',cents,'discountFixedCents',nullif(fixed,0),'discountBps',nullif(bps,0),
      -- Monto del envío regalado: se reporta como obsequio, no como descuento.
      'giftDiscount',case when coalesce((p_input->>'giftDiscount')::boolean,false) then true end));$n$);
  execute definition;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 7. Finanzas
-- ---------------------------------------------------------------------------
create or replace function public.get_luxury_finance_report(p_store uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare report jsonb;
begin
  if not private.can_manage_luxury_folios(p_store) then raise exception 'Se requiere un administrador de Luxury.'; end if;
  if p_from > p_until then raise exception 'El intervalo de fechas no es válido.'; end if;

  with operational as materialized (
    select f.*, f.issued_on as issue_day
    from public.luxury_service_folios f where f.store_id=p_store and not f.is_test
  ), active_folios as materialized (
    select * from operational where cancelled_at is null
  ), issued as (
    select * from active_folios where (p_from is null or issue_day>=p_from) and (p_until is null or issue_day<=p_until)
  ), customer_payments as (
    select nullif(payment->>'receivedOn','')::date as movement_day, (payment->>'cents')::bigint as cents
    from active_folios cross join lateral jsonb_array_elements(payments) as payment
  ), receipts as (
    select * from customer_payments where movement_day is not null
      and (p_from is null or movement_day>=p_from) and (p_until is null or movement_day<=p_until)
  ), settlement_notes as (
    -- Notas de crédito (-) o débito (+) de las liquidaciones: ajustan costo y pago a la vez.
    select provider_id, provider_name, note_cents as cents, paid_on from public.folio_supplier_settlements
    where store_id=p_store and note_cents <> 0
  ), period_notes as (
    select * from settlement_notes where (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
  ), supplier_paid as (
    select cents, paid_on from public.luxury_folio_supplier_payments
    where store_id=p_store and (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
    union all select cents, paid_on from period_notes
  ), expenses as (
    select * from public.luxury_operating_expenses
    where store_id=p_store and (p_from is null or paid_on>=p_from) and (p_until is null or paid_on<=p_until)
  ), supplier_paid_to_date as (
    select folio_id,line_key,sum(cents) as cents from public.luxury_folio_supplier_payments
    where store_id=p_store group by folio_id,line_key
  ), costs as (
    select c.*, coalesce(p.cents,0) as paid_cents, f.issue_day
    from public.luxury_folio_supplier_costs c join active_folios f on f.id=c.folio_id
    left join supplier_paid_to_date p on p.folio_id=c.folio_id and p.line_key=c.line_key
    where c.store_id=p_store
  ), period_costs as (
    select * from costs where (p_from is null or issue_day>=p_from) and (p_until is null or issue_day<=p_until)
  ), provider_balances as (
    select provider_id, max(provider_name) as provider, sum(cents) as cents, sum(paid_cents) as paid,
      sum(cents-paid_cents) as due
    from (
      select provider_id, provider_name, cents, paid_cents from costs
      union all select provider_id, provider_name, cents, cents from settlement_notes
    ) balances group by provider_id having sum(cents-paid_cents)>0
  ), gift_lines as (
    -- Obsequios: producto (costo del inventario), envío completo (lo que se paga al
    -- proveedor, ya incluido en sus costos) y monto regalado del envío (ya rebajado de lo facturado).
    select f.id as folio_id, f.issue_day, line,
      case
        when line->>'gift'='true' and line->>'kind'='product'
          then coalesce((line->>'giftUnitCostCents')::bigint,0) * (line->>'units')::numeric
        when line->>'gift'='true'
          then coalesce((select c.cents from public.luxury_folio_supplier_costs c
            where c.folio_id=f.id and c.line_key::text=line->>'financeKey'),0)
        else coalesce((line->>'discountCents')::bigint,0)
      end as cents,
      case when line->>'gift'='true' and line->>'kind'='product' then 'product'
        when line->>'gift'='true' then 'shipment' else 'amount' end as gift_kind
    from issued f cross join lateral jsonb_array_elements(f.lines) line
    where line->>'gift'='true' or line->>'giftDiscount'='true'
  ), first_visit as (
    select customer_id,min(issue_day) as first_day from active_folios group by customer_id
  ), month_customers as (
    select to_char(f.issue_day,'YYYY-MM') as month, f.customer_id, min(v.first_day) as first_day
    from issued f join first_visit v using(customer_id) group by 1,2
  ), monthly_events as (
    select to_char(issue_day,'YYYY-MM') as month,'billed' as kind,total_cents as cents from issued
    union all select to_char(movement_day,'YYYY-MM'),'received',cents from receipts
    union all select to_char(paid_on,'YYYY-MM'),'supplierPaid',cents from supplier_paid
    union all select to_char(paid_on,'YYYY-MM'),'expenses',cents from expenses
    union all select to_char(issue_day,'YYYY-MM'),'gifts',cents::bigint from gift_lines
    union all select month,case when to_char(first_day,'YYYY-MM')=month then 'new' else 'returning' end,1 from month_customers
  ), monthly as (
    select month,coalesce(sum(cents) filter(where kind='billed'),0) as billed,
      coalesce(sum(cents) filter(where kind='received'),0) as received,
      coalesce(sum(cents) filter(where kind='supplierPaid'),0) as supplier_paid,
      coalesce(sum(cents) filter(where kind='expenses'),0) as expenses,
      coalesce(sum(cents) filter(where kind='gifts'),0) as gifts,
      coalesce(sum(cents) filter(where kind='new'),0) as new_customers,
      coalesce(sum(cents) filter(where kind='returning'),0) as returning_customers
    from monthly_events group by month
  ), service_events as (
    select case when line->>'kind'='shipment' then line->>'description' else line->>'kind' end as service,
      (line->>'cents')::bigint as billed,
      case when line->>'gift'='true' and line->>'kind'='product' then (line->>'giftUnitCostCents')::bigint * (line->>'units')::bigint else 0 end as costs
    from issued cross join lateral jsonb_array_elements(lines) line
    union all
    select case when c.service_kind='shipment' then line->>'description' else c.service_kind end,0,c.cents
    from period_costs c join issued f on f.id=c.folio_id
    cross join lateral jsonb_array_elements(f.lines) line
    where line->>'financeKey'=c.line_key::text
  ), services as (
    select service,sum(billed) as billed,sum(costs) as costs from service_events group by service
  ), expense_categories as (
    select category,count(*) as count,sum(cents) as cents from expenses group by category
  )
  select jsonb_build_object(
    'discounts', coalesce((select sum(case when line->>'kind'='discount' then -(line->>'cents')::bigint
      when line->>'giftDiscount'='true' then 0
      else (line->>'discountCents')::bigint end) from issued cross join lateral jsonb_array_elements(lines) line),0),
    'rounding', coalesce((select sum(-(line->>'cents')::bigint) from issued cross join lateral jsonb_array_elements(lines) line
      where line->>'kind'='rounding'),0),
    'giftCosts', coalesce((select round(sum(cents))::bigint from gift_lines),0),
    -- Parte de los obsequios que no aparece en otro costo (solo productos regalados).
    'giftExtraCosts', coalesce((select round(sum(cents))::bigint from gift_lines where gift_kind='product'),0),
    'giftBreakdown', jsonb_build_object(
      'product', coalesce((select round(sum(cents))::bigint from gift_lines where gift_kind='product'),0),
      'shipment', coalesce((select round(sum(cents))::bigint from gift_lines where gift_kind='shipment'),0),
      'amount', coalesce((select round(sum(cents))::bigint from gift_lines where gift_kind='amount'),0)),
    'giftUnits', coalesce((select sum((line->>'units')::numeric)
      from issued cross join lateral jsonb_array_elements(lines) line where line->>'gift'='true'),0),
    'billed', coalesce((select sum(total_cents) from issued),0),
    'received', coalesce((select sum(cents) from receipts),0),
    'undatedReceipts', coalesce((select sum(cents) from customer_payments where movement_day is null),0),
    'customerDue', coalesce((select sum(total_cents-paid_cents) from active_folios where payment_control),0),
    'supplierCosts', coalesce((select sum(cents) from period_costs),0) + coalesce((select sum(cents) from period_notes),0),
    'supplierNotes', coalesce((select sum(cents) from period_notes),0),
    'supplierPaid', coalesce((select sum(cents) from supplier_paid),0),
    'supplierDue', coalesce((select sum(due) from provider_balances),0),
    'expenses', coalesce((select sum(cents) from expenses),0),
    'providers', coalesce((select jsonb_agg(to_jsonb(p) order by due desc,provider) from provider_balances p),'[]'),
    'monthly', coalesce((select jsonb_agg(to_jsonb(m) order by month desc) from monthly m),'[]'),
    'services', coalesce((select jsonb_agg(to_jsonb(s) order by billed desc,service) from services s),'[]'),
    'expenseCategories', coalesce((select jsonb_agg(to_jsonb(e) order by cents desc,category) from expense_categories e),'[]')
  ) into report;
  return report;
end;
$function$;

commit;
