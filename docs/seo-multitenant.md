# SEO multi-tenant de PerlaMarketplace

## Diagnóstico

Los endpoints anteriores resolvían el host con listas independientes y aplicaban el sitemap corporativo a cualquier host ausente. El middleware excluía estos endpoints de los rewrites de tienda. La asignación de dominios de Vercel funcionaba y la respuesta incorrecta se generaba en Next.js. La petición directa con `--resolve elcorralcriollo.com:443:216.150.1.1` reprodujo la URL corporativa en el XML.

Los sitemaps anteriores eran dinámicos. La coincidencia de respuestas entre El Corral y Perla se explica por el fallback del código. La auditoría no encontró evidencia de contaminación del CDN. Sí encontró la prioridad de `X-Forwarded-Host` en varios metadatos, canonicals heredados de la portada en categorías y el canonical corporativo apuntando al apex que redirige a `www`.

| Host solicitado | Sitemap en producción al auditar | Hosts de los `loc` | Sitemap esperado con el cambio |
| --- | --- | --- | --- |
| `elcorralcriollo.com` | 200 XML, 1 URL | `perlamarketplace.com` | 200 XML de El Corral |
| `el-corral-criollo.perlamarketplace.com` | 200 XML, 1 URL | `perlamarketplace.com` | 308 al sitemap de El Corral |
| `wfcargoenviospsl.com` | 200 XML, 3 URLs | `wfcargoenviospsl.com` | 200 XML con portada, remesas y avisos públicos |
| `luxurytravelpoint.com` | 200 XML, 351 URLs | `luxurytravelpoint.com` | 200 XML con viajes publicados y guías traducidas |
| `perlamarketplace.com` | 308 a `www`, 200 XML, 1 URL | `perlamarketplace.com` | 308 a `www`, 200 XML con URL corporativa de `www` |

Vercel marcó los cinco hosts y `www.perlamarketplace.com` como verificados dentro del proyecto. Se comprobaron XML, cabeceras HTTP, directivas `Sitemap` y canonicals de una muestra de páginas en producción.

## Archivos y comportamiento

| Archivos | Cambio |
| --- | --- |
| `app/sitemap.xml/route.ts`, `app/robots.txt/route.ts` | Sustituyen las rutas de metadatos anteriores. Responden según el host, sin caché compartida. |
| `lib/saas/seo-routes.ts`, `lib/saas/store-metadata.ts`, `middleware.ts` | Validan la autoridad y la asocian a una tienda activa. Seleccionan el origen canónico existente y permiten las rutas públicas de módulos. Robots y el middleware usan la misma lista de rutas privadas. |
| `lib/saas/seo-sitemap.ts`, `lib/services/settings.ts` | Consultan el catálogo público mediante el ID resuelto. Incluyen productos activos, visibles, sin borrado lógico y que se venden por separado. Publican las categorías activas con página propia. Los catálogos de más de 500 productos o categorías obtienen un índice con bloques de hasta 500 por tipo. |
| `lib/storefront/item-public-url.ts`, `app/tienda/[slug]/` | Alinean el canonical del listado, categorías y productos con el sitemap. La ficha genera su vista social e imagen principal desde un producto visible y consulta el precio y stock vigentes. Un producto no público devuelve 404 en la ruta indexable. |
| `app/page.tsx`, `app/{contacto,servicios,rastrear,menu,reservas,restaurante,viajes}/`, `lib/saas/structured-data.ts` | Aplican metadatos de la empresa y la página, y emiten Organization, Product, Offer y BreadcrumbList cuando hay datos. Conservan el esquema Restaurant de DeParis, que es un subtipo de LocalBusiness. Los alternates de idioma se conservan para las rutas con traducciones publicadas. |
| `tests/tenant-seo.test.mjs`, pruebas de metadatos y `.github/workflows/tenant-branding.yml` | Cubren aislamiento, alteración de la autoridad reenviada, cambios de catálogo, rangos, rutas privadas, XML, módulo habilitado, traducciones y datos estructurados. |
| `scripts/seo/validate-sitemaps.py`, `vercel.json` | Validador HTTPS posterior al despliegue. Desactiva despliegues Git de la rama `fix/tenant-seo`. |

## Riesgos y criterios operativos

- El campo `stores.domain` es el registro de publicación existente. El alta o sustitución de ese valor debe ocurrir después de verificar que el dominio apunta al proyecto y sirve HTTPS en Vercel. Sin dominio registrado, se usa `stores.subdomain`. La aplicación no consulta Vercel ni verifica DNS y TLS en cada solicitud. La desactivación de una tienda deja su sitemap fuera de servicio.
- Las páginas del subdominio conservan sus enlaces y flujos existentes. Declaran el dominio preferido mediante canonical. Su sitemap redirige al sitemap canónico para que Search Console valide las URLs en la propiedad de destino.
- Las consultas usan roles públicos y la clave de la tienda en cada operación. Las páginas de cartas privadas, carrito, pago y rastreo por código quedan fuera del sitemap. Robots restringe rastreo y `X-Robots-Tag` aporta `noindex`; el control de acceso sigue en las rutas existentes.
- Los bloques del sitemap se consultan por rango, con orden por ID. Una publicación o baja mientras el robot recorre varios bloques puede desplazar una URL al bloque contiguo. El siguiente rastreo obtiene el catálogo actual.
- Las páginas de productos verifican visibilidad antes de emitir HTML indexable. Esto agrega una lectura pública de configuración y evita que el HTML del producto mantenga precios o disponibilidad en caché ISR. La latencia de la ficha debe medirse en el entorno de Vercel cuando se autorice el despliegue.
- Perla sigue ejecutándose en Next.js 16.2.9 con el middleware existente. Next advierte sobre la futura migración a `proxy`. Esta rama se concentra en SEO y preserva las rutas de autenticación, checkout y pagos.

## Validación después de un despliegue autorizado

1. Verifica los dominios en Vercel, comprueba HTTPS y revisa que cada tienda activa tenga su dominio canónico y subdominio correctos.
2. Ejecuta el validador desde una red con acceso público. Recorre los índices, revisa los hosts de enlaces y traducciones, valida XML y comprueba el HTTP, Content-Type, canonical y noindex de cada página.

   ```bash
   python3 scripts/seo/validate-sitemaps.py --all-pages
   curl -i --resolve elcorralcriollo.com:443:216.150.1.1 https://elcorralcriollo.com/sitemap.xml
   curl -i https://el-corral-criollo.perlamarketplace.com/sitemap.xml
   curl -i https://elcorralcriollo.com/robots.txt
   ```

3. Valida dos productos reales con la prueba de resultados enriquecidos de Google. Compara precio efectivo en USD, disponibilidad e imagen con la ficha. Comprueba una categoría activa y un producto oculto, exclusivo para combos o inactivo. Si hay una tienda de pruebas, cambia su catálogo y constata que el próximo sitemap refleja la publicación.
4. Envía el sitemap de El Corral en la propiedad de `https://elcorralcriollo.com/` de Search Console. Si existe una entrada anterior en la propiedad del subdominio, retírala y comprueba la URL canónica que Google selecciona con Inspección de URL. Haz lo mismo en las propiedades canónicas de WF Cargo, Luxury y Perla.
