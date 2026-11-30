create or replace function private.quote_luxury_shipping_offer(p_rate public.shipping_rates,p_weight numeric)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  regular_price numeric;
  offer_cents bigint;
  excess_cents bigint;
  handling_cents bigint;
begin
  if p_rate.luxury_offer_lb is null or p_weight is null or p_weight not between 0.01 and 100000 or p_weight <> round(p_weight,2)
    then raise exception 'Indica un peso válido con hasta dos decimales.'; end if;
  select r.rate_per_lb into regular_price from public.shipping_rates r
  join public.shipping_service_types t on t.id=r.service_type_id and t.store_id=r.store_id and t.is_active
  where r.store_id=p_rate.store_id and r.country_id=p_rate.country_id and r.scope_type='country'
    and r.transport_mode=p_rate.transport_mode and r.is_active
    and t.code=case p_rate.transport_mode when 'sea' then 'luxury-sea' when 'air' then 'luxury-air' end
  order by r.priority,r.id limit 1;
  if regular_price is null or regular_price <= 0 then raise exception 'Configura la tarifa regular correspondiente antes de usar la oferta.'; end if;
  offer_cents := round(least(p_weight,p_rate.luxury_offer_lb)*p_rate.rate_per_lb*100);
  excess_cents := round(greatest(p_weight-p_rate.luxury_offer_lb,0)*regular_price*100);
  handling_cents := round(p_rate.fixed_fee*100);
  return jsonb_build_object('returningOffer',true,'offerRate',p_rate.rate_per_lb,'offerLimitLb',p_rate.luxury_offer_lb,
    'offerCents',offer_cents,'additionalCents',excess_cents,'handlingCents',handling_cents,
    'regularRate',regular_price,'cents',offer_cents+excess_cents+handling_cents);
end;
$$;