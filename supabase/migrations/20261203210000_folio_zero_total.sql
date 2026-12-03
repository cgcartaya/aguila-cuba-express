-- Facturación: permitir folios con total $0 (descuento u obsequio del 100 %) y
-- aranceles de $0. Un folio de $0 no necesita pagos y se considera pagado.

begin;

alter table public.luxury_service_folios drop constraint if exists luxury_service_folios_total_cents_check;
alter table public.luxury_service_folios add constraint luxury_service_folios_total_cents_check check (total_cents >= 0);

alter table public.luxury_service_folios alter column payment_status set expression as (
  case
    when not payment_control then 'unrecorded'
    when total_cents = 0 then 'paid'
    when paid_cents = 0 then 'pending'
    when paid_cents < total_cents then 'partial'
    else 'paid'
  end
);

do $patch$
declare
  definition text := pg_get_functiondef(
    'private.write_folio_with_mode(uuid,uuid,uuid,uuid,jsonb,bigint,jsonb,bigint,integer,date,date,boolean)'::regprocedure);
  marker text;
begin
  marker := $m$or (price = 0 and line->>'kind' not in ('product','pickup','discount'))$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró la validación de importe.'; end if;
  definition := replace(definition, marker, $n$or (price = 0 and line->>'kind' not in ('product','pickup','discount','customs'))$n$);

  marker := $m$if cents = 0 and line->>'kind' not in ('product','pickup','discount') then$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró la validación de centavos.'; end if;
  definition := replace(definition, marker, $n$if cents = 0 and line->>'kind' not in ('product','pickup','discount','customs') then$n$);

  marker := $m$if total <= 0 then raise exception 'El total de la factura debe ser mayor que cero.'; end if;$m$;
  if position(marker in definition) = 0 then raise exception 'write_folio_with_mode: no se encontró la validación del total.'; end if;
  definition := replace(definition, marker, $n$if total < 0 then raise exception 'El total de la factura no puede ser negativo.'; end if;$n$);
  execute definition;
end
$patch$;

commit;
