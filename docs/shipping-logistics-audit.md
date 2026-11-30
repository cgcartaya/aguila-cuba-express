# Auditoría del módulo de envíos de Perla Marketplace

Base revisada `main` en `40061d0`. La revisión de producción consultó metadatos de columnas y políticas de Supabase en solo lectura. El trabajo de implementación se limita a la Fase 1.

## Diagnóstico y reutilización

| Área | Implementación actual | Decisión |
| --- | --- | --- |
| Alta y numeración | `lib/services/shipping.ts` utiliza `create_numbered_shipment` y `create_remittance_numbered_shipment`, después completa la fila y guarda artículos y cargos. | Mantener los RPC, referencias y flujo actual. La persistencia en varias operaciones condiciona la captura de instantáneas. |
| Modalidades, destinos y venta | `shipping_service_types`, `shipping_rates`, países, provincias, municipios, localidades y cargos adicionales. Luxury y Xpress tienen resoluciones específicas. | Reutilizar claves y leer el precio realmente guardado. Proteger las reglas de venta existentes. |
| Aduana | Catálogo en `lib/shipping/customs-catalog.ts`, importes por tienda en `shipping_customs_catalog_rates` y cargos en el envío. | Ampliar con procedencia y vigencia, y separar costos comerciales de importes aduanales. Mantener validez de configuraciones anteriores. |
| Contactos | `shipping_customers`, `shipping_recipients`, `shipping_customer_recipients` y RPC de búsqueda, alta y duplicados. | Extender directorio y validaciones de forma opcional, incluidos los vínculos que utiliza Luxury. |
| Etiquetas y rastreo | Documentos existentes por envío, contenidos y rastreo público. Facturas públicas usan proyecciones y enlaces propios. | Reutilizar el generador y las referencias existentes. El bulto tendrá ID propio y un campo separado para HBL externo. |
| Viajes y manifiestos | `shipping_trips` vincula envíos y ya tiene estado y manifiestos, incluido PDF. | Reutilizar presentación y exportación. Modelar despacho como consolidación de bultos por proveedor sin duplicar el flujo de viajes. |
| Facturación | El envío guarda importe, saldo y pago. Las pantallas de factura y el flujo de cobro ya consumen esos valores. | Añadir una plantilla optativa que lea los importes persistidos. Separar pago del cliente, obligaciones a proveedores y facturación de Perla. |
| Folios Luxury | `luxury_folio_options`, asignaciones a servicios, costos y pagos de proveedores de Luxury. | Reutilizar patrones de gestión. Mantener las entidades y reglas específicas de folios en su ámbito actual. |
| Comisiones SaaS | `shipping_platform_billing`, `shipping_platform_charges` y un trigger sobre el alta de `shipments`. | Conservar la frontera de cobro. El alta de un bulto, despacho u obligación no debe insertar otro envío. |

La auditoría confirmó RLS en envíos, catálogos, viajes y contactos. Las políticas de acceso difieren por tabla y rol. El directorio de proveedores y los costos requieren permisos propios, incluso para consultas directas desde Supabase. Los PR abiertos que devolvió la búsqueda fueron #219, sobre OAuth en el casillero WF, y #9, sobre un catálogo de combos. No se identificó conflicto directo con este cambio inicial.

## Arquitectura y dependencias

1. **Fase 1.** Proveedores por tienda, cobertura y reglas de selección, versiones de tarifas, reglas de distribución, activación explícita e instantáneas financieras por envío.
2. **Fase 2.** Contactos opcionales por país y proveedor. Conservar los identificadores de las relaciones existentes.
3. **Fase 3.** Enlace de bultos a `shipments`, artículos por bulto, HBL externo, etiquetas, plantilla y versión congelada de documentos nuevos.
4. **Fase 4.** Despachos, pertenencia de bultos, recepción, incidencias, evidencias e historial. Garantizar una pertenencia activa compatible mediante una restricción transaccional.
5. **Fase 5.** Obligación por despacho y proveedor, ajustes, pagos, créditos y trazabilidad. Generar obligaciones idempotentes a partir de costos confirmados. Distribuir por bulto los importes compartidos y conciliar sus centavos con el total de la orden.
6. **Fases 6 y 7.** Reportes por moneda y calidad de costos, pruebas de compatibilidad y revisión en preview. Las fases de contactos y bultos pueden prepararse independientemente, pero los despachos necesitan bultos y las cuentas por pagar requieren despachos y costos confirmados.

El modelo de costos vive fuera de `shipments` y de los documentos públicos. La ausencia de un costo se representa como desconocida. Mantener importes decimales exactos en PostgreSQL, aplicar una regla explícita de redondeo por moneda y excluir costos incompletos de cualquier cálculo de margen consolidado. El uso de un proveedor o de la captura financiera dependerá de configuración explícita por agencia.

## Fase 1 en detalle

- **Directorio y almacenamiento inicial.** Crear y editar proveedores, conservar inactivos y guardar los componentes monetarios con moneda y vigencia. La primera entrega agrega estas tablas y el directorio en Ajustes de envíos.
- **Cobertura y tarifa.** Referenciar modalidades y destinos existentes con relaciones acotadas al tenant. Definir precedencia por especificidad y rechazar empates de reglas o vigencias superpuestas. Completar tipos de mercancía, dimensiones, fórmulas de volumen explícitas, mínimos, intervalos, revisión de versiones y advertencias en el panel.
- **Reglas financieras.** Definir por concepto cuánto se transfiere, cuánto se retiene y qué corresponde a terceros. Configurar la base para porcentajes y el método de reparto. Leer el importe final desde el envío guardado. Mostrar cobros efectivos con su propia fuente y fecha. Mantener desconocidos los costos o las bases ausentes.
- **Confirmación.** En el flujo avanzado, usar una operación del servidor con clave idempotente que confirme el envío y su instantánea de manera consistente. Antes de escoger el punto de escritura, verificar en un entorno de prueba las variantes normal, remesas, productos físicos, catálogos y pagos. El trigger actual de comisión corre en el INSERT, antes de que el servicio termine de guardar los demás datos. Adjuntar el costo a ese evento registraría instantáneas prematuras. El flujo sencillo sigue la ruta actual.
- **Interfaz y permisos.** Comparar costo, venta y margen solo para roles autorizados. Habilitar la captura por agencia una vez que el resolver, la confirmación y las regresiones estén verificados. Hoy el directorio se limita a propietarios, administradores y administradores SaaS, sujeto a la configuración de acceso.

## Verificación antes de activar

- Probar dos tiendas y un usuario operativo, con lecturas y escrituras directas, referencias cruzadas, acceso anónimo y módulo inactivo.
- Registrar nuevos envíos con y sin configuración, incluyendo la variante de remesas y productos. Comparar consecutivos, precios, saldos, cobros, comisión SaaS y documentos históricos contra la base.
- Probar vigencias, unidades, mínimos, moneda, costos desconocidos, redondeo, cambios de tarifa posteriores, reintentos y dos confirmaciones concurrentes. En el caso de 50 lb de prueba, verificar USD 99.50 facturados, USD 70.00 transferibles y USD 29.50 retenidos.
- Validar las fases futuras con bultos concurrentes, consolidación parcial, cancelación, pagos parciales, conciliación e impresión. Incluir rastreo, facturas y checkout de tenants representativos, además de folios Luxury.

La primera migración solo crea configuración nueva y empieza vacía. Se debe aplicar en un entorno de prueba antes de abrir el panel a agencias. La reversión funcional del primer cambio de interfaz consiste en retirar su acceso desde ajustes y conservar los datos configurados.
