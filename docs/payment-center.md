# Plataformas de pago

## Auditoría sobre bb46c10

La página en /admin/settings/payments obtenía Connect, cuenta propia y Clover por separado. Square contenía el selector global. La nueva vista conserva las rutas administrativas y usa la operación provider de payment-settings/square para los cambios. Los permisos se comprueban en servidor para el ID solicitado, con perfil activo y pertenencia activa OWNER o ADMIN, o super_admin. Se monta un panel nuevo por tienda y se descartan las respuestas de carga antiguas.

| Conexión | Persistencia y disponibilidad | Confirmación |
| --- | --- | --- |
| Stripe | stores.stripe_mode, cuenta y capacidad de cobro para Connect, claves propias para direct. getStoreStripeContext determina la disponibilidad del checkout. La activación directa requiere también el secreto del webhook. | Stripe valida el cuerpo con constructEvent y usa stripe-webhook-handler. La comisión de aplicación se calcula solo en Connect. |
| Clover | store_clover_settings por tienda. Hosted Checkout reutiliza sesiones vivas de igual importe. El índice parcial impide sesiones competidoras. | El webhook comprueba firma, comercio, tipo y aprobación. settle_clover_payment bloquea la sesión y concilia importes, pedidos o envíos. Una prueba de URL no liquida pagos. |
| Square | store_square_settings con OAuth cifrado, ubicación, estado y entorno. También requiere configuración del servidor y flags de checkout. | La firma vincula URL y cuerpo. La liquidación de square_payment_sessions es transaccional. begin_square_disconnect bloquea la revocación si procede. |

payment-availability usa la selección explícita o Clover habilitado con credenciales y después Stripe. create-order guarda active_payment_provider en checkout_payment_provider, incluido null. pay-with-card consulta el pedido, no la selección actual. Los pedidos null consultan Clover habilitado y en su defecto Stripe, nunca Square. Con Clover habilitado pero incompleto puede fallar el cobro aunque la disponibilidad automática encuentre Stripe. Corregir los datos antes de activar. La primera activación de Clover desde el selector se bloquea si hay pedidos heredados pendientes sin eliminar ni cancelar. Cambiar el selector no deshabilita Clover para envíos ni modifica pedidos. La lógica heredada sigue siendo dinámica para pedidos sin proveedor, incluidos los vencidos que se reactiven. Revisar esos pedidos antes de cambiar la habilitación. Evitar cambiar cuentas o modalidad con sesiones abiertas. No se implementó una nueva deduplicación en Stripe.

La migración Square original referencia NEW.location_id en una función ordinaria. La migración de este PR corrige esa referencia, mantiene la validación de ubicación contra Square en el servidor y añade una operación transaccional para habilitar y seleccionar Clover. No actualiza filas al instalarse.

## Operación

1. Confirma el nombre de tienda y entorno. Las cuentas se gestionan por separado. Cambiar pasarela muestra el destino antes de confirmar. Automática vuelve a la prioridad heredada.
2. [Clover](clover-payments.md). En Settings → Ecommerce → Hosted Checkout genera el Private Ecommerce Token de ese comercio. Indica Merchant ID y, para una página específica, el identificador tras /configs/. Registra la URL HTTPS de la tienda en /api/webhooks/clover/[storeId], conserva vacías las Redirect URLs y copia el Signing Secret. No sustituyas una URL de producción por una de preview. Test URL y la comprobación GET solo miden acceso. Comprueba en Sandbox que una transacción aprobada llega firmada, liquida una vez y deja el pedido pagado antes de activar. No uses Sandbox en una tienda operativa.
3. [Square](square-payments.md). Autoriza mediante OAuth, verifica la conexión y selecciona una ubicación apta en USD. Verificar no sustituye una ubicación ausente. Si ya no es válida, elige otra antes de cobrar. Cambia de pasarela y concilia pendientes antes de revocar.
4. Stripe Connect. Completa la autorización y verifica que admite cargos. La comisión de aplicación sigue las reglas de la tienda. Para cuenta propia, configura una clave secreta o restringida en Developers y registra checkout.session.completed en Workbench para /api/webhooks/stripe-direct/[storeId]. Guarda el signing secret del mismo entorno y selecciona la modalidad. Los secretos vacíos se conservan. Una configuración guardada no acredita entrega de eventos.
5. Diagnóstico. Los recuentos Clover y Square son sesiones por tienda. Las listas de revisión muestran hasta 20 por pasarela. Stripe solo cuenta pedidos pendientes asignados explícitamente. El histórico de Clover no acredita las claves actuales ni tiene fecha de liquidación. Square aporta paid_at. Revisa los eventos del proveedor y compara los importes antes de repetir o reembolsar. Un guion indica falta de datos.

## Compatibilidad y validación

Validación local con dobles, PostgreSQL en memoria y navegador aislado. Sin acceso a cuentas reales ni cobros. Las capturas de la página con datos simulados quedan fuera del repositorio. Se probaron anchos 320, 390, 768, 1024 y 1366. El panel ofrece ES/EN local porque el administrador no dispone de un proveedor de idioma compartido.

| Cliente | Evidencia en código y pruebas | Pendiente antes de producción |
| --- | --- | --- |
| Alvarez Travel | Sin rotación de claves, cambio de rutas ni escritura al abrir. Firma y reutilización de checkout probadas. | Contrastar comercio, página, webhook, envíos y pedidos existentes en modo lectura. |
| WF Cargo | No se autoriza de nuevo al abrir ni se escribe ubicación al verificar. Aislamiento y liquidación repetida probados. | Confirmar comercio, ubicación y selección actuales. |
| El Corral Criollo | La prueba de entrega conserva 50 USD más 10 USD de entrega. Pickup habilitado en el fixture elimina la tarifa. Ambos guardan Clover. | La configuración de referencia trae pickup desactivado. Validar habilitación deseada, inventario y ciclo completo Sandbox con comercio independiente. |
| Stripe | Se conservaron los servicios, eventos y cálculo de comisiones. Se probó la conservación de claves directas. | Contrastar modalidad, permisos, importes y eventos de prueba para ambas modalidades. |

Ejecutar npm run lint, npx tsc --noEmit, npm run build y node --test tests/*.test.mjs. La suite focalizada incluye payment-center, clover-payments, square-payments, stripe-direct-settings, product-shipping, checkout-customer, tenant-seo, mixed-remittance y remittance-checkout. Usar credenciales simuladas. Probar dos pestañas con tiendas distintas, respuesta tardía, sesión expirada y doble clic antes de aprobar.

## Despliegue y reversión

1. En staging aislado aplicar solo supabase/migrations/20261212090000_payment_center.sql tras las migraciones de Clover y Square. Validar permisos de service_role y rechazo de roles de navegador. No se requieren variables nuevas.
2. Probar el cambio con pedidos explícitos y null, pagos en curso y reenvío de eventos firmados. Contrastar totales, stock, comisiones, recibos y conciliación. Resolver fallos relevantes y solicitar aprobación antes de fusionar o desplegar.
3. Tras aprobación, aplicar primero la migración y después la app. Verificar en lectura las selecciones previas y observar fallos de checkout, firmas y pendientes. No reautorizar comercios durante el despliegue.
4. Ante regresión, volver al artefacto anterior y dejar las funciones compatibles instaladas. No revertir pedidos ni borrar sesiones. Si hubo cambios manuales, conciliar primero y restaurar la selección por tienda con confirmación, teniendo en cuenta la prioridad Clover en automático. No revocar tokens ni restaurar secretos desde registros.
