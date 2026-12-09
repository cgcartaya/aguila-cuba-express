begin;

create table private.parent_child_closing_adjustments (
  id bigint generated always as identity primary key,
  parent_store_id uuid not null references public.stores(id),
  child_store_id uuid not null references public.stores(id),
  source_id uuid not null,
  source_kind text not null check (source_kind in ('charge', 'payment')),
  original_date date not null,
  posted_on date not null,
  delta_cents bigint not null check (delta_cents <> 0),
  reason text not null,
  actor uuid,
  created_at timestamptz not null default now(),
  check (posted_on > original_date)
);
create index parent_child_closing_adjustments_pair
  on private.parent_child_closing_adjustments(parent_store_id, child_store_id, original_date, posted_on);
revoke all on private.parent_child_closing_adjustments from public, anon, authenticated;

create function private.capture_closed_agency_adjustment()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  previous jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  current_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_data jsonb := coalesce(current_row, previous);
  parent_id uuid;
  child_id uuid;
  payment boolean := tg_table_name = 'parent_child_payments';
  cutoff date;
  today date := (clock_timestamp() at time zone 'America/New_York')::date;
begin
  parent_id := (row_data->>case when payment then 'parent_store_id' else 'billing_parent_store_id' end)::uuid;
  child_id := (row_data->>case when payment then 'child_store_id' else 'store_id' end)::uuid;
  if parent_id is null or coalesce((row_data->>'is_test')::boolean, false) then return null; end if;

  perform pg_advisory_xact_lock(hashtextextended('agency-close:' || parent_id || ':' || child_id, 0));
  select (max(month) + interval '1 month')::date - 1 into cutoff
    from private.parent_child_closings where parent_store_id = parent_id and child_store_id = child_id;
  if cutoff is null then return null; end if;

  insert into private.parent_child_closing_adjustments (
    parent_store_id, child_store_id, source_id, source_kind, original_date, posted_on, delta_cents, reason, actor
  )
  select parent_id, child_id, (row_data->>'id')::uuid, case when payment then 'payment' else 'charge' end,
    event_date, greatest(today, cutoff + 1), sum(cents),
    case
      when payment and current_row->>'voided_at' is not null then coalesce(current_row->>'void_reason', 'Anulación de abono')
      when payment then 'Registro de abono con fecha de un período cerrado'
      when current_row is null or current_row->>'cancelled_at' is not null then 'Anulación de folio de un período cerrado'
      when previous is null then 'Emisión de folio con fecha de un período cerrado'
      else 'Corrección de folio de un período cerrado'
    end,
    auth.uid()
  from (
    select (entry.row_value->>case when payment then 'received_on' else 'issued_on' end)::date as event_date,
      entry.sign * case when payment then
        case when entry.row_value->>'voided_at' is null then -(entry.row_value->>'cents')::bigint else 0 end
      else
        case when entry.row_value->>'cancelled_at' is null then coalesce((
          select sum((line->>'parentCents')::bigint) from jsonb_array_elements(entry.row_value->'lines') line
        ), 0) else 0 end
      end as cents
    from (values (previous,-1), (current_row,1)) entry(row_value,sign)
    where entry.row_value is not null
  ) changes
  where event_date <= cutoff
  group by event_date
  having sum(cents) <> 0;

  return null;
end;
$$;
revoke all on function private.capture_closed_agency_adjustment() from public, anon, authenticated;

create trigger capture_closed_agency_folio_adjustment
after insert or delete or update of lines, issued_on, cancelled_at on public.luxury_service_folios
for each row execute function private.capture_closed_agency_adjustment();

create trigger capture_closed_agency_payment_adjustment
after insert or delete or update of cents, received_on, voided_at on private.parent_child_payments
for each row execute function private.capture_closed_agency_adjustment();

-- Move a backdated change from its original date to its posting date while keeping
-- the all-time balance unchanged. Both legs are visible in a live statement.
create function private.parent_child_adjustment_entries(p_parent uuid, p_child uuid)
returns table (entry_id text, entry_date date, cents bigint, reason text, source_id uuid, source_kind text, actor uuid)
language sql stable set search_path='' as $$
  select a.id || leg.suffix, leg.entry_date, leg.cents, a.reason || leg.label, a.source_id, a.source_kind, a.actor
  from private.parent_child_closing_adjustments a
  cross join lateral (values
    ('-original', a.original_date, -a.delta_cents, ' · Diferido al período abierto'),
    ('-posted', a.posted_on, a.delta_cents, '')
  ) leg(suffix, entry_date, cents, label)
  where a.parent_store_id = p_parent and a.child_store_id = p_child;
$$;
revoke all on function private.parent_child_adjustment_entries(uuid,uuid) from public, anon, authenticated;

alter function public.get_parent_child_statement(uuid,uuid,date,date) rename to parent_child_statement_base;
alter function public.parent_child_statement_base(uuid,uuid,date,date) set schema private;
revoke all on function private.parent_child_statement_base(uuid,uuid,date,date) from public, anon, authenticated;

create function public.get_parent_child_statement(p_parent uuid, p_child uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  statement jsonb := private.parent_child_statement_base(p_parent,p_child,p_from,p_until);
  opening_delta bigint;
  period_delta bigint;
  movements jsonb;
begin
  select coalesce(sum(cents) filter (where entry_date < p_from),0),
    coalesce(sum(cents) filter (where (p_from is null or entry_date >= p_from)
      and (p_until is null or entry_date <= p_until)),0)
    into opening_delta, period_delta
  from private.parent_child_adjustment_entries(p_parent,p_child);
  select coalesce(jsonb_agg(item order by item->>'date', item->>'kind' desc, item->>'sort', item->>'id'), '[]'::jsonb)
    into movements
  from (
    select value as item from jsonb_array_elements(statement->'movements')
    union all
    select jsonb_build_object('kind','adjustment','date',entry_date,'id',entry_id,'cents',cents,
      'reason',reason,'sourceId',source_id,'sourceKind',source_kind,'actor',actor,
      'actorName',(select nullif(btrim(p.full_name), '') from public.profiles p where p.id = actor),'sort',entry_id)
    from private.parent_child_adjustment_entries(p_parent,p_child)
    where (p_from is null or entry_date >= p_from) and (p_until is null or entry_date <= p_until)
  ) entries;
  return statement || jsonb_build_object(
    'openingCents', (statement->>'openingCents')::bigint + opening_delta,
    'adjustmentsCents', period_delta,
    'closingCents', (statement->>'closingCents')::bigint + opening_delta + period_delta,
    'movements', movements);
end;
$$;
revoke all on function public.get_parent_child_statement(uuid,uuid,date,date) from public, anon;
grant execute on function public.get_parent_child_statement(uuid,uuid,date,date) to authenticated;

do $$
declare
  definition text := pg_get_functiondef('public.save_parent_child_closing(uuid,uuid,date)'::regprocedure);
  marker text := '  cutoff := (p_month + interval ''1 month'')::date - 1;';
begin
  if strpos(definition, marker) = 0 then raise exception 'No se encontró el cálculo del corte.'; end if;
  execute replace(definition, marker,
    '  perform pg_advisory_xact_lock(hashtextextended(''agency-close:'' || p_parent || '':'' || p_child, 0));' || chr(10) || marker);
end;
$$;

do $$
declare
  definition text := pg_get_functiondef('private.agency_period_cash(uuid,uuid,date,date)'::regprocedure);
  marker text := '), 0) - coalesce(sum(p.cents), 0)';
begin
  if strpos(definition, marker) = 0 then raise exception 'No se encontró el saldo de Agencias hijas.'; end if;
  execute replace(definition, marker, marker || $adjust$
    + coalesce((select sum(a.cents) from private.parent_child_adjustment_entries(p_parent, p_child) a
      where p_until is null or a.entry_date <= p_until), 0)$adjust$);
end;
$$;


commit;
