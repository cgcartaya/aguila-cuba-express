alter table public.stores
  add column module_analytics_enabled boolean not null default false,
  add column module_marketing_enabled boolean not null default false;

-- Conserva el acceso de los comercios existentes y la analítica web de YoYo.
update public.stores
set module_analytics_enabled = module_store_enabled is distinct from false
      or module_menu_enabled is true or slug = 'yoyo-envios',
    module_marketing_enabled = module_store_enabled is distinct from false
where parent_store_id is null;

grant select (module_analytics_enabled, module_marketing_enabled) on public.stores to authenticated, anon;
notify pgrst, 'reload schema';
