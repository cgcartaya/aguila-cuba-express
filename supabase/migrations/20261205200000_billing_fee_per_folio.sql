-- Facturación: la comisión de la plataforma pasa a ser un importe fijo por factura emitida,
-- sin importar el servicio (reemplaza la comisión por servicio, que no tenía tiendas usándola).
-- Además, activar Facturación desde "Módulos contratados" deja lista su configuración.
begin;

alter table public.billing_module_settings
  add column if not exists fee_per_folio numeric(12,2) not null default 0
    check (fee_per_folio >= 0 and fee_per_folio <= 10000),
  -- Solo las facturas emitidas desde este momento pagan la comisión vigente.
  add column if not exists fee_since timestamptz;

-- Una comisión por factura (no anulada ni de prueba); se registra una sola vez.
do $$
declare def text;
begin
  def := pg_get_functiondef('private.sync_billing_folio_operations()'::regprocedure);
  def := replace(def, $r$    insert into public.shipping_platform_charges (shipment_id, store_id, tracking_code, operation_type, amount)
    select 'folio:' || (l.value->>'financeKey'), new.store_id,
      'FOLIO-' || lpad(new.folio::text, 6, '0'), 'billing', r.fee
    from jsonb_array_elements(new.lines) l
    join public.billing_platform_rates r on r.store_id = new.store_id and r.service_kind = l.value->>'kind'
    where l.value ? 'financeKey' and new.created_at >= r.created_at
    on conflict (shipment_id) do nothing;$r$, $r$    insert into public.shipping_platform_charges (shipment_id, store_id, tracking_code, operation_type, amount)
    select 'folio:' || new.id, new.store_id, 'FOLIO-' || lpad(new.folio::text, 6, '0'), 'billing', b.fee_per_folio
    from public.billing_module_settings b
    where b.store_id = new.store_id and b.fee_per_folio > 0 and b.fee_since is not null and new.created_at >= b.fee_since
    on conflict (shipment_id) do nothing;$r$);
  if position('fee_per_folio' in def) = 0 then raise exception 'No se pudo actualizar sync_billing_folio_operations'; end if;
  execute def;
end $$;

-- Activar el módulo en la tienda crea su configuración de Facturación (reglas estándar).
create or replace function private.ensure_billing_module_settings()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.module_billing_enabled then
    insert into public.billing_module_settings (store_id) values (new.id) on conflict (store_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.ensure_billing_module_settings() from public, anon, authenticated;
drop trigger if exists ensure_billing_module_settings on public.stores;
create trigger ensure_billing_module_settings after insert or update of module_billing_enabled on public.stores
  for each row execute function private.ensure_billing_module_settings();

commit;
