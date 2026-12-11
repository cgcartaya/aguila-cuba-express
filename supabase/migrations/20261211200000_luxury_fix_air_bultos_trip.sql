-- Luxury: los bultos aéreos #2458 (folio 2601116) y #2644 (folio 2601088) quedaron en el
-- viaje marítimo del 23 nov o sin viaje. Se pasan a SALIDA AEREA LUNES 23 DE NOVIEMBRE.
begin;
update public.shipments
set trip_id = 'e42d9b5e-6e67-4a7d-8e76-5d59be28eafa', trip_order = null, updated_at = now()
where store_id = '57f60bbe-35a7-46f2-99a6-484414a3b893'
  and package_number in (2458, 2644)
  and billing_folio_id in ('60d5667e-6e16-4c33-b3c4-39a121e21563', '1628dd4b-6c0e-47d6-9640-fe7e1c796d97')
  and deleted_at is null;
select public.normalize_shipping_trip_orders('57f60bbe-35a7-46f2-99a6-484414a3b893', 'e42d9b5e-6e67-4a7d-8e76-5d59be28eafa');
select public.normalize_shipping_trip_orders('57f60bbe-35a7-46f2-99a6-484414a3b893', 'e7f860bd-bb3e-4630-890e-369b633b0320');
commit;
