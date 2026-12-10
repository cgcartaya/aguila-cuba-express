alter table public.checkout_settings
  add column delivery_mile_tiers jsonb,
  add constraint checkout_settings_delivery_mile_tiers_array
    check (
      delivery_mile_tiers is null or
      case when jsonb_typeof(delivery_mile_tiers) = 'array'
        then jsonb_array_length(delivery_mile_tiers) > 0
        else false
      end
    );

comment on column public.checkout_settings.delivery_mile_tiers is
  'Tramos ordenados de entrega en EE. UU. {upToMiles, fee, minimumOrder}. NULL mantiene la tarifa proporcional por kilómetro para la modalidad distance.';
