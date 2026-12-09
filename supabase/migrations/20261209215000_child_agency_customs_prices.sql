begin;

-- Reference amounts for the WF Cargo catalogue. Keep in sync with wf-zas-customs-data.ts.
-- Order: air, sea, express. Nonmonetary values retain their catalogue meaning.
create table private.wf_customs_reference (
  article text primary key,
  prices jsonb not null
);
revoke all on private.wf_customs_reference from public, anon, authenticated;

insert into private.wf_customs_reference(article, prices) values
  ('Aeronaves no tripuladas', '[7000,6000,3000]'),
  ('Aire Acondicionado Mayor de 1 tonelada y hasta 2 toneladas', '[3000,2500,1901]'),
  ('Aire Acondicionado Mayor de ¾ toneladas y hasta 1 tonelada', '[1000,1000,1000]'),
  ('Aires Acondicionado hasta ¾ toneladas', '[600,600,600]'),
  ('Alarmas contra intrusos', '[300,300,300]'),
  ('Alfombras y similares', '[300,300,300]'),
  ('Amortiguadores', '[300,300,300]'),
  ('Aparatos de medición y precisión (cintas métricas, niveles, multímetros, voltímetros y similares)', '[300,300,300]'),
  ('Articulos para la practica de deportes con pelota (bate, ned, raqueta, careta, cascos, petos, guantes, guantillas)', '[300,300,300]'),
  ('Artículos para la práctica de deportes náuticos (snocker, aletas, caretas, tablas de surf)', '[300,300,300]'),
  ('Asiento para moto o ciclomotor', '[300,300,250]'),
  ('Asiento trasero de Auto', '[350,350,350]'),
  ('Aspiradora', '[300,300,300]'),
  ('Backup (UPS)', '[300,300,250]'),
  ('Baldosas, azulejos', '[300,300,250]'),
  ('Balón para gas', '[300,300,250]'),
  ('Balsas y salvavidas', '[300,300,250]'),
  ('Bañaderas', '[1000,1000,1000]'),
  ('Barra estabilizadora', '[300,300,250]'),
  ('Batería para propulsión de bicicletas, patinetas y carriolas eléctricas', '["restricted",300,"restricted"]'),
  ('Baterías lithium Aereo', '[1800,"restricted",1800]'),
  ('Baterías o acumuladores de litio para auto', '["restricted",300,"restricted"]'),
  ('Batidora', '[300,300,250]'),
  ('Bicicleta estática', '[2000,2000,2000]'),
  ('Bicicletas', '[300,300,250]'),
  ('Bicicletas eléctricas y de pedaleo asistido', '[500,500,330]'),
  ('Bobina de encendido', '[300,300,250]'),
  ('Bolsa de hasta 49 Kg de cementos gris / blanco y otros cementos', '[300,300,250]'),
  ('Bombas de aceite, combustible, agua y cloche', '[300,300,250]'),
  ('Bombas de agua o compresores para agua', '[300,300,150]'),
  ('Buros', '[300,300,150]'),
  ('Butacas delantera', '[300,300,250]'),
  ('Cables de electricidad', '[400,400,400]'),
  ('Cafetera', '[300,300,250]'),
  ('Cafetera eléctrica', '[300,300,250]'),
  ('Caja 12 x 12 x 12 Alimentos, Aseo y Medicinas', '["restricted",null,"restricted"]'),
  ('Caja 14 x 14 x 14 Alimentos, Aseo, y Medicinas', '["restricted",null,"restricted"]'),
  ('Caja 15 x 15 x 15 Alimentos Aseo y Medicinas', '["restricted",null,"restricted"]'),
  ('Caja 16 x 16 x 16 Alimentos Aseo y Medicinas', '["restricted",null,"restricted"]'),
  ('Caja 18 x 18 x 18 Alimentos Aseo y Medicinas', '["restricted",null,"restricted"]'),
  ('Caja de seguridad', '[1000,1000,1000]'),
  ('Caja decodificadora digital TV', '[300,300,250]'),
  ('Caja Marítima 18 x 18 x 18 (3 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 20 x 20 x 20 (5 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 22 x 22 x 22 (6 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 24 x 24 x 24 (8 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 36 x 22 x 22 (11 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 36 x 24 x 24 (12 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 36 x 31 x 24 (16 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja Marítima 42 x 29 x 25 (18 ft³)', '["restricted","restricted","restricted"]'),
  ('Caja para Aceites y Liquidos', '["restricted",null,"restricted"]'),
  ('Cajas de Velocidad de Auto', '[500,500,481]'),
  ('Calentador de agua eléctrico', '[300,300,253]'),
  ('Calentador de Agua Gas', '[300,300,250]'),
  ('Cámara de vigilancia para auto', '[700,700,660]'),
  ('Cámaras de vídeo', '[500,500,500]'),
  ('Cámaras fotográficas', '[300,300,250]'),
  ('Cámaras para neumáticos de autos ligeros', '[300,300,250]'),
  ('Cámaras para neumáticos de autos pesados', '[300,300,150]'),
  ('Cámaras para neumáticos de motos o ciclomotores', '[300,300,150]'),
  ('Camas de Masaje sin Kit de Tatuar', '[4700,4700,4700]'),
  ('Caminadoras', '[2001,2001,2001]'),
  ('Camisa pistón', '[300,300,250]'),
  ('Campanas Extractoras', '[500,500,430]'),
  ('Capot', '[300,300,280]'),
  ('Carburador', '[300,300,250]'),
  ('Carteles Lumínicos', '[2500,2500,2500]'),
  ('Casco o armazón de refrigeradores, freezer y aires acondicionados', '[1216,1216,1216]'),
  ('Cenefas', '[300,300,250]'),
  ('Ciclomotores eléctricos de hasta dos plazas', '[900,900,887]'),
  ('Cigüeñal', '[300,300,180]'),
  ('Cocina y hornillas eléctricas de vitrocerámica por inducción de uno o más focos, con y sin horno', '[300,300,150]'),
  ('Cocina y hornos de gas', '[400,400,279]'),
  ('Cocinas y hornillas eléctricas con horno de Gas', '[4000,4000,4000]'),
  ('Cocinas y hornillas eléctricas sin Horno', '[500,500,430]'),
  ('Colchones', '[300,300,250]'),
  ('Columpios', '[2500,2500,2500]'),
  ('Cómodas y gaveteros', '[500,500,430]'),
  ('Componentes, partes y piezas de aeronaves no tripuladas', '[300,300,250]'),
  ('Compresores de equipos de clima y refrigeración', '[300,300,250]'),
  ('Congeladores o freezer domésticos', '[1600,1600,1600]'),
  ('Consolas de vídeo juegos', '[800,800,487]'),
  ('Cortadora de césped portátiles', '[500,500,500]'),
  ('Cristal de puerta o ventanilla', '[300,300,250]'),
  ('Defensa (delantera y trasera)', '[300,300,250]'),
  ('Delco (distribuidor)', '[300,300,250]'),
  ('Despulpadoras', '[2500,2500,2500]'),
  ('Diferencial de vehículos ligeros', '[500,500,481]'),
  ('Diferencial de vehículos pesados', '[2460,2460,2460]'),
  ('Disco duro incluyendo el HDD player', '[300,300,250]'),
  ('Dispensadores de agua', '[300,300,300]'),
  ('Dispositivos de almacenamiento, memorias y similares', '[300,300,250]'),
  ('Dispositivos para redes de datos (routers, switches y similares).', '[500,500,430]'),
  ('Ducha eléctrica', '[300,300,250]'),
  ('Embutidoras', '[2500,2500,2500]'),
  ('Encendido eléctrico', '[300,300,250]'),
  ('Equipo de musica portatil', '[500,500,430]'),
  ('Equipo integrado multifuncional para ejercicio muscular (Hércules)', '[3016,3016,3016]'),
  ('Equipos de cómputo y similares. Microcomputadora completa de mesa', '[887,887,887]'),
  ('Equipos de cómputo y similares. Microcomputadora portátil (laptop).', '[null,null,null]'),
  ('Equipos de cómputo y similares. Mini laptop', '[null,null,null]'),
  ('Equipos de cómputo y similares. Table PC, dispositivos para la lectura digital y productos similares', '[null,null,null]'),
  ('Equipos de fax inalámbricos', '[659,659,659]'),
  ('Equipos de música', '[300,300,250]'),
  ('Equipos y accesorios para sistemas Fotovoltaicos por Avion', '[150,"restricted",150]'),
  ('Equipos y accesorios para sistemas Fotovoltaicos por Barco', '["restricted",300,"restricted"]'),
  ('Escaladora de hacer Ejercicios', '[2001,2001,2001]'),
  ('Escaleras domésticas', '[300,300,250]'),
  ('Estantes', '[2000,2000,2000]'),
  ('Extensor de rango de 1500kva hasta 15000kva', '[35000,35000,35000]'),
  ('Extensor de rango de 900kva hasta 1500kva', '[25000,25000,25000]'),
  ('Extensor de rango hasta 900kva', '[11000,11000,11000]'),
  ('Extintores de hasta 100kg', '[3500,3500,3500]'),
  ('Extractor de grasa y campana', '[500,500,430]'),
  ('Fax alámbrico', '[500,500,430]'),
  ('Filtros de agua', '[300,300,250]'),
  ('Freidora eléctrica', '[300,300,300]'),
  ('Generadores Electricos, Baterias o acumuladores de litio por Avion', '[2000,"restricted",2000]'),
  ('Generadores Electricos, Baterias o acumuladores de Litio por Barco', '["restricted",1000,"restricted"]'),
  ('Geolocalizador', '[500,500,430]'),
  ('Guardafangos', '[300,300,250]'),
  ('Herramientas con motor incorporado', '[300,300,250]'),
  ('Herramientas de mano (alicates, cepillos metálicos, cutters, etc)', '[300,300,250]'),
  ('Herramientas eléctricas con motor incorporado', '[300,300,300]'),
  ('Hieleras hasta 50kg', '[3500,3500,3500]'),
  ('Hilo de pescar', '[300,300,250]'),
  ('Horno microonda', '[300,300,250]'),
  ('Hornos eléctricos para uso doméstico', '[700,700,659]'),
  ('Implementos no eléctricos para cocción de alimentos (Calderos, ollas, cazuelas, sartenes)', '[300,300,250]'),
  ('Impresoras. Fotocopiadoras', '[350,350,350]'),
  ('Instrumentos de cuerda', '[300,300,250]'),
  ('Instrumentos de percusión', '[900,900,887]'),
  ('Instrumentos de teclado', '[900,900,887]'),
  ('Instrumentos de viento', '[900,900,887]'),
  ('Intercomunicadores domésticos', '[300,300,250]'),
  ('Jacuzzi', '[4800,4800,4800]'),
  ('Juego de comedor', '[500,500,481]'),
  ('Juego de cuarto', '[700,700,659]'),
  ('Juego de mueble de cocinas compuesta por módulos sin electrodomésticos incluidos', '[2000,2000,2000]'),
  ('Juego de neveras plásticas portátiles', '[300,300,279]'),
  ('Juego de sala', '[700,700,659]'),
  ('Juego herramientas de mano', '[700,700,700]'),
  ('Juegos inflables para uso doméstico', '[4816,4816,4816]'),
  ('Juguetes de propulsión eléctrica o no, para ser montados por niños', '[300,300,250]'),
  ('Juguetes inflables para niños', '[300,300,250]'),
  ('Juguetes que funcionen con baterías, por control remoto, mecánicos y similares', '[300,300,250]'),
  ('Kit o set de baterías de Gel', '[500,500,430]'),
  ('Kit o set de frenos (mangueras, pastillas, discos)', '[300,300,250]'),
  ('Lámparas eléctricas de señalización y alumbrado', '[300,300,250]'),
  ('Las demás partes, piezas y accesorios de bicicletas, bicicletas eléctricas, patinetas y carriolas eléctricas', '[300,300,250]'),
  ('Lasqueadoras', '[3000,3000,3000]'),
  ('Lava vajilla doméstico', '[500,500,430]'),
  ('Lavamanos con o sin pedestal', '[300,300,250]'),
  ('Libreros', '[300,300,250]'),
  ('Licuadora', '[300,300,250]'),
  ('Linternas', '[300,300,250]'),
  ('Llantas para autos ligeros', '[300,300,250]'),
  ('Llantas para autos pesados', '[500,500,430]'),
  ('Llantas para motos o ciclomotores', '[300,300,250]'),
  ('Llaves Mezcladoras', '[300,300,250]'),
  ('Llaves mezcladoras para fregaderos o duchas', '[300,300,250]'),
  ('Los demás accesorios, partes, piezas de autos, motos y ciclomotores', '[300,300,250]'),
  ('Los demás artículos para la práctica de deportes', '[300,300,250]'),
  ('Los demás instrumentos musicales', '[1444,1444,1444]'),
  ('Los demás juguetes', '[300,300,250]'),
  ('Los demás materiales de construcción', '[300,300,250]'),
  ('Los demás muebles', '[700,700,659]'),
  ('Luces de Escenario', '[5200,5200,5200]'),
  ('Mangueras', '[300,300,250]'),
  ('Manufacturas p/uso de construcción', '[300,300,250]'),
  ('Máquina de coser, tejer y bordar', '[300,300,250]'),
  ('Maquina de Granizados y Helados', '[3000,3000,3000]'),
  ('Máquina de pelar eléctrica', '[300,300,250]'),
  ('Máquina de Rositas de Maíz', '[1700,1700,1700]'),
  ('Máquinas lavadoras/ secadoras domésticas', '[500,500,500]'),
  ('Marquetería, cofres, cajas, estuches de joyería y similares', '[300,300,250]'),
  ('Matajuntas', '[300,300,250]'),
  ('Medicina, Aseo y Alimentos Aéreo Regular', '[100,"restricted","restricted"]'),
  ('Medicina, Aseo y Alimentos Express', '["restricted","restricted",null]'),
  ('Mesa de Masaje Plegable', '[6700,6700,6700]'),
  ('Mesa para computadoras', '[300,300,250]'),
  ('Mezclador de sonido', '[2001,2001,2001]'),
  ('Microcomputadora completa de Mesa Mesa', '[900,900,887]'),
  ('Microcomputadora portátil (laptop).', '[null,null,null]'),
  ('Micrófonos alámbricos y sus accesorios', '[400,400,250]'),
  ('Minibar', '[700,700,659]'),
  ('Miscelánea', '["restricted","weight:0.30","restricted"]'),
  ('Misceláneas Aérea', '[null,"restricted","restricted"]'),
  ('Misceláneas Express', '["restricted","restricted",null]'),
  ('Mochila fumigadora sin motor de combustión', '[300,300,250]'),
  ('Molinos', '[300,300,250]'),
  ('Monitor de computadora', '[300,300,250]'),
  ('Motor de arranque', '[300,300,250]'),
  ('Motores marinos que no excedan los 10 caballos de fuerza (HP)', '[4700,4700,4666]'),
  ('Motores marinos que no excedan los 60 caballos de fuerza (HP)', '[4900,4900,4816]'),
  ('Motos de Combustión Interna', '[300,300,300]'),
  ('Muebles para uso del bebé (cuna, coches, corrales, mecedoras, andadores y similares)', '[300,300,250]'),
  ('Neumáticos para autos ligeros (con o sin cámaras)', '[300,300,250]'),
  ('Neumáticos para autos pesados (con o sin cámaras)', '[500,500,430]'),
  ('Neumáticos para motos o ciclomotores (con o sin cámaras)', '[400,400,400]'),
  ('Neveras exhibidoras ni horizontal ni vertical hasta 12 pies cúbicos', '[28000,18000,18000]'),
  ('Neveras plásticas portátiles', '[300,300,250]'),
  ('Olla arrocera eléctrica', '[300,300,250]'),
  ('Olla asadora de convección halógena', '[300,300,250]'),
  ('Olla multifunción eléctrica', '[300,300,250]'),
  ('Olla vaporera eléctrica', '[300,300,250]'),
  ('Otras baterías y acumuladores', '["restricted",300,"restricted"]'),
  ('Otros artículos electrodomésticos', '[500,500,450]'),
  ('Otros herrajes de cualquier tipo', '[300,300,250]'),
  ('Otros productos', '[500,500,450]'),
  ('Otros tipos de motores de equipos electrodomésticos', '[400,400,250]'),
  ('Panel Solar', '[130,130,130]'),
  ('Papel fotográfico', '[300,300,250]'),
  ('Papel para impresos', '[300,300,250]'),
  ('Parabrisas', '[700,700,659]'),
  ('Parrillada o grill', '[300,300,250]'),
  ('Partes, piezas y accesorios de compresores y bombas para agua', '[300,300,250]'),
  ('Partes, piezas y accesorios de productos fotográficos y cinematográficos', '[500,500,500]'),
  ('Patinetas y carriolas eléctricas', '[400,400,250]'),
  ('Picador de especies y vegetales', '[300,300,300]'),
  ('Piezas de muebles (silla, mesa, butaca, sillones y similares)', '[300,300,250]'),
  ('Pinturas, barnices, pigmentos y diluentes', '["restricted",300,"restricted"]'),
  ('Piscinas', '[900,900,887]'),
  ('Pistones', '[1000,1000,578]'),
  ('Pizarra (con o sin relojes)', '[500,500,430]'),
  ('Planchas eléctricas domésticas', '[300,300,250]'),
  ('Plantas de soldar de pequeño formato', '[300,300,300]'),
  ('Plantas generadoras de electricidad hasta 900w de Combustión', '["restricted",null,"restricted"]'),
  ('Plantas generadoras de electricidad. Mayores de 1500w hasta 15 Kw de Combustión', '["restricted",4800,"restricted"]'),
  ('Plantas generadoras de electricidad. Mayores de 900w hasta 1500w de Combustión', '["restricted",2460,"restricted"]'),
  ('Plasticadora-Selladora', '[4000,4000,4000]'),
  ('Procesador de alimentos', '[300,300,250]'),
  ('Procesadores y Cortadores de Alimentos', '[3500,3500,3500]'),
  ('Producto Carácter Comercial', '[null,null,null]'),
  ('Proyectores (Data show) y similares', '[400,400,400]'),
  ('Puente delantero', '[500,500,430]'),
  ('Puertas', '[500,500,500]'),
  ('Radiador', '[300,300,250]'),
  ('Radio reproductora para auto', '[300,300,250]'),
  ('Refrigeradores domésticos', '[1500,1500,1450]'),
  ('Remolque o arrastre ligero sin propulsión', '[1500,1500,1444]'),
  ('Repisas', '[300,300,250]'),
  ('Reproductor de vídeo', '[500,500,450]'),
  ('Revestimientos para el suelo, techos', '[300,300,250]'),
  ('Rodamientos', '[300,300,250]'),
  ('Sandwichera eléctrica', '[300,300,250]'),
  ('Sartenes eléctricos y similares', '[300,300,250]'),
  ('Scanners', '[300,300,250]'),
  ('Secador (para cabellos) de pie', '[300,300,250]'),
  ('Secador o rizador / plancha de pelo', '[300,300,250]'),
  ('Sillas giratorias', '[300,300,250]'),
  ('Sistema de video vigilancia', '[2000,2000,2000]'),
  ('Sistema limpia parabrisas', '[300,300,250]'),
  ('Sistemas de clima para autos', '[300,300,253]'),
  ('Table PC, dispositivos para la lectura digital y productos similares', '[null,null,null]'),
  ('Tanques de agua', '[300,300,250]'),
  ('Tapa Maletero', '[300,300,280]'),
  ('Taza de baño', '[300,300,250]'),
  ('Teatro en casa o similares', '[500,500,481]'),
  ('Teléfonos celulares o inteligentes', '[null,null,null]'),
  ('Teléfonos convencionales alámbricos', '[300,300,250]'),
  ('Teléfonos inalámbricos', '[300,300,250]'),
  ('Televisor de 32"', '[2000,2000,2000]'),
  ('Televisor de 42"', '[4700,4700,4700]'),
  ('Televisor de 43"', '[4700,4700,4700]'),
  ('Televisor de 50"', '[4700,4700,4700]'),
  ('Televisor de 55"', '[4700,4700,4700]'),
  ('Televisor de 65"', '[5900,5900,5900]'),
  ('Televisor de 75"', '[5900,5000,5900]'),
  ('Televisor de 85"', '[5900,5900,5900]'),
  ('Televisor de 90"', '[5900,5900,5900]'),
  ('Televisores convencionales', '[300,300,300]'),
  ('Tiendas de campaña y toldos', '[500,500,500]'),
  ('Timón para auto', '[300,300,250]'),
  ('Torre de computadora', '[300,300,253]'),
  ('Tostadora eléctrica de pan', '[300,300,250]'),
  ('Trampolines', '[3000,3000,3000]'),
  ('Transmisores de radio estaciones fijas, móviles ysus dispositivos y amplificadores de potencia', '[400,400,279]'),
  ('Triciclo Eléctrico', '[300,300,"restricted"]'),
  ('Tubo de escape de autos y motos', '[300,300,250]'),
  ('Útiles intercambiables para máquinas herramientas eléctricas', '[300,300,250]'),
  ('Válvulas de motor', '[300,300,250]'),
  ('Ventanas', '[300,300,250]'),
  ('Ventiladores', '[300,300,250]');

create function private.wf_customs_price(p_store uuid, p_article text, p_mode text)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(
    (select case when o.restricted then to_jsonb('restricted'::text) else to_jsonb(o.amount_cents) end
      from public.shipping_customs_mode_overrides o
      where o.store_id = p_store and o.article = p_article and o.mode = p_mode),
    (select r.prices -> (case p_mode when 'air' then 0 when 'sea' then 1 when 'express' then 2 end)
      from private.wf_customs_reference r where r.article = p_article)
  );
$$;
revoke all on function private.wf_customs_price(uuid,text,text) from public, anon, authenticated;

create function private.guard_customs_child_price()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  principal uuid;
  parent_slug text;
  parent_price jsonb;
  minimum integer;
begin
  select s.parent_store_id into principal from public.stores s where s.id = new.store_id;
  if principal is null then return new; end if;
  select slug into parent_slug from public.stores where id = principal;
  if tg_table_name = 'shipping_customs_mode_overrides' then
    parent_price := case when parent_slug = 'wf-cago'
      then private.wf_customs_price(principal, new.article, new.mode)
      else (select case when o.restricted then to_jsonb('restricted'::text) else to_jsonb(o.amount_cents) end
        from public.shipping_customs_mode_overrides o
        where o.store_id = principal and o.article = new.article and o.mode = new.mode) end;
    if new.restricted then return new; end if;
    if parent_price = '"restricted"'::jsonb then
      raise exception 'La agencia madre restringe este artículo en esta modalidad.' using errcode = '23514';
    end if;
    if jsonb_typeof(parent_price) = 'number' then minimum := parent_price::integer; end if;
  else
    select o.amount_cents into minimum from public.shipping_customs_catalog_rates o
      where o.store_id = principal and o.article_id = new.article_id;
  end if;
  if new.amount_cents < minimum then
    raise exception 'El precio debe ser igual o mayor a $% (precio de la agencia madre).', to_char(minimum / 100.0, 'FM999999990.00')
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_customs_child_price() from public, anon, authenticated;

create trigger guard_customs_child_mode_price before insert or update on public.shipping_customs_mode_overrides
  for each row execute function private.guard_customs_child_price();
create trigger guard_customs_child_catalog_price before insert or update on public.shipping_customs_catalog_rates
  for each row execute function private.guard_customs_child_price();

create function public.get_agency_customs_pricing(p_store uuid, p_allow_modalities boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  principal uuid;
  parent_name text;
  parent_slug text;
  own_slug text;
  use_modes boolean;
begin
  if not private.can_access_shipping_customs_rates(p_store, false) then
    raise exception 'Sin acceso a los aranceles de esta agencia.' using errcode = '42501';
  end if;
  select s.parent_store_id, s.slug, p.name, p.slug into principal, own_slug, parent_name, parent_slug
    from public.stores s left join public.stores p on p.id = s.parent_store_id where s.id = p_store;
  use_modes := p_allow_modalities and coalesce(parent_slug, own_slug) = 'wf-cago';
  return jsonb_build_object('parentName', parent_name, 'useModes', use_modes,
    'canEdit', private.can_access_shipping_customs_rates(p_store, true),
    'prices', case when use_modes then coalesce((
      select jsonb_agg(jsonb_build_object('article', r.article, 'mode', m.mode,
        'parentPrice', case when principal is not null then private.wf_customs_price(principal, r.article, m.mode) end,
        'ownPrice', case when o.restricted then to_jsonb('restricted'::text) else to_jsonb(o.amount_cents) end))
      from private.wf_customs_reference r cross join (values ('air'),('sea'),('express')) m(mode)
      left join public.shipping_customs_mode_overrides o on o.store_id = p_store and o.article = r.article and o.mode = m.mode
    ),'[]'::jsonb) else coalesce((
      select jsonb_agg(jsonb_build_object('article', rates.article_id,
        'parentPrice', rates.parent_price, 'ownPrice', rates.own_price))
      from (
        select o.article_id,
          max(o.amount_cents) filter (where o.store_id = principal) as parent_price,
          max(o.amount_cents) filter (where o.store_id = p_store) as own_price
        from public.shipping_customs_catalog_rates o
        where o.store_id in (p_store,principal)
        group by o.article_id
      ) rates
    ),'[]'::jsonb) end);
end;
$$;

-- Save an article's three modalities in one transaction. RLS and the price
-- trigger also apply to callers writing the existing table directly.
create function public.save_agency_customs_modes(p_store uuid, p_article text, p_air jsonb, p_sea jsonb, p_express jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  entry record;
begin
  if not private.can_access_shipping_customs_rates(p_store, true) then
    raise exception 'Sin permiso para cambiar los aranceles.' using errcode = '42501';
  end if;
  for entry in select * from (values ('air',p_air),('sea',p_sea),('express',p_express)) e(mode, price) loop
    if entry.price is null or entry.price = 'null'::jsonb then
      delete from public.shipping_customs_mode_overrides
        where store_id = p_store and article = p_article and mode = entry.mode;
    else
      if jsonb_typeof(entry.price) <> 'number' and entry.price <> '"restricted"'::jsonb then
        raise exception 'El arancel debe ser un importe o una restricción.' using errcode = '23514';
      end if;
      insert into public.shipping_customs_mode_overrides(store_id,article,mode,amount_cents,restricted)
        values (p_store,p_article,entry.mode,case when jsonb_typeof(entry.price) = 'number' then entry.price::integer end,
          entry.price = '"restricted"'::jsonb)
        on conflict (store_id,article,mode) do update set amount_cents = excluded.amount_cents,
          restricted = excluded.restricted, updated_at = now(), updated_by = auth.uid();
    end if;
  end loop;
end;
$$;
revoke all on function public.get_agency_customs_pricing(uuid,boolean),
  public.save_agency_customs_modes(uuid,text,jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.get_agency_customs_pricing(uuid,boolean),
  public.save_agency_customs_modes(uuid,text,jsonb,jsonb,jsonb) to authenticated;

commit;
