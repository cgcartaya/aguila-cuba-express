-- Teléfono alternativo opcional del destinatario (se copia al envío al elegir el destinatario).
alter table public.shipping_recipients add column if not exists phone_alt text
  check (phone_alt is null or phone_alt ~ '^[0-9]{4,20}$');
