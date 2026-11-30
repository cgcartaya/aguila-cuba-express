-- Minimal shape of the production relations used by the two P0 migrations.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema storage;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth, storage to anon, authenticated, service_role;
create table public.shipments (
  id text primary key,
  store_id uuid,
  customer_id uuid,
  deleted_at timestamp with time zone,
  recipient_identity_card text,
  tracking_code text,
  created_at timestamp with time zone,
  sender_name text,
  sender_phone text,
  recipient_name text,
  recipient_phone text,
  recipient_address text,
  location text,
  contains_package boolean,
  contains_money boolean,
  service_type_name text,
  service_price numeric,
  amount_paid numeric,
  balance_due numeric,
  extra_fees_total numeric,
  discount_amount numeric,
  package_number bigint,
  package_contents jsonb,
  physical_products jsonb,
  physical_products_total numeric,
  store_products jsonb,
  store_products_total numeric,
  money_amount numeric,
  money_commission_rate numeric,
  money_commission numeric,
  money_discount numeric,
  money_total numeric,
  money_delivery_amount numeric,
  money_delivery_currency text,
  money_exchange_rate numeric,
  weight_lb numeric,
  rate_per_lb numeric,
  products_only boolean,
  package_billing_mode text,
  weight_subtotal numeric
);
create table public.shipment_items (
  id uuid primary key,
  shipment_id text,
  store_id uuid,
  sort_order integer,
  created_at timestamp with time zone,
  item_type text,
  description text,
  quantity numeric,
  unit text,
  unit_price numeric,
  discount_amount numeric,
  total numeric
);
create table public.payment_receipts (
  id uuid primary key,
  shipment_id text,
  store_id uuid,
  folio text,
  amount numeric,
  payment_method text,
  created_at timestamp with time zone
);
create table public.store_settings (
  id uuid primary key,
  store_id uuid,
  store_name text,
  zelle_info text,
  order_notification_email text,
  slogan text,
  phone text,
  whatsapp text,
  email text,
  address text,
  city text,
  facebook text,
  instagram text,
  minimum_order numeric,
  delivery_fee numeric,
  menu_delivery_fee numeric,
  free_delivery_from numeric,
  delivery_message text,
  logo_url text,
  favicon_url text,
  hide_products_without_images boolean,
  show_hero boolean,
  show_promotions boolean,
  show_featured_products boolean,
  show_categories boolean,
  show_combos boolean,
  show_products boolean,
  show_delivery_banner boolean,
  show_help_card boolean,
  show_footer boolean,
  menu_timezone text,
  menu_orders_paused boolean,
  menu_pause_message text,
  menu_estimated_prep_minutes integer,
  menu_show_usd_equivalent boolean,
  menu_cup_per_usd numeric,
  menu_exchange_rate_source text,
  menu_exchange_rate_updated_at timestamp with time zone,
  menu_cup_per_eur numeric,
  menu_eur_exchange_rate_source text,
  menu_eur_exchange_rate_updated_at timestamp with time zone
);
create table public.orders (
  id uuid primary key,
  store_id uuid
);
create table public.order_items (
  id uuid primary key,
  order_id uuid
);
create table public.profiles (
  id uuid primary key,
  active boolean,
  role text
);
create table public.stores (
  id uuid primary key,
  is_active boolean
);
create table public.store_users (
  store_id uuid,
  user_id uuid,
  role text,
  active boolean
);
create table public.products (
  id uuid primary key,
  store_id uuid
);
create table public.product_images (
  id uuid primary key,
  product_id uuid
);

create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
grant all on all tables in schema public, storage to anon, authenticated, service_role;
alter table public.shipments enable row level security;
alter table public.store_settings enable row level security;
alter table public.order_items enable row level security;
alter table public.product_images enable row level security;
alter table storage.objects enable row level security;
create policy shipments_open_temp on public.shipments for all using (true) with check (true);
create policy "Allow all store_settings" on public.store_settings for all using (true) with check (true);
create policy "Allow public select order_items" on public.order_items for select using (true);
create policy "Allow public insert order_items" on public.order_items for insert with check (true);
create policy "Allow delete product images" on public.product_images for delete using (true);
create policy "Allow insert product images" on public.product_images for insert with check (true);
create policy "Allow update product images" on public.product_images for update using (true) with check (true);
create policy "Public can read product images" on public.product_images for select using (true);
create policy legacy_storage_all on storage.objects for all using (true) with check (true);
create function public.get_public_shipping_invoice(text) returns jsonb language sql as $$ select null::jsonb $$;
create function public.get_public_payment_receipt(text) returns jsonb language sql as $$ select null::jsonb $$;
