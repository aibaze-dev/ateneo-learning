# Contexto del producto y diseño inicial de datos

## Analíticas livianas (15/11/2026)

Implementadas localmente por tienda: historial mínimo de vistas de landing/checkout con fecha del servidor e identificador HMAC de IP, únicos por rango y timeline diario. Se conserva cada visita registrada para mantener trazabilidad; desde la protección persistente se registra una por navegador/tienda/página/día, con marcas locales confirmadas e idempotencia en Convex; no se guarda la IP original. La sección Analíticas incluye filtros y últimas 20 visitas. Se usa la zona horaria de negocio existente y no se suman únicos diarios para obtener los del período. Los datos empiezan al desplegar la medición; no hay reconstrucción retroactiva ni purga automática. Detalles y configuración en README, sección Analíticas por tienda.

Actualizado: 2026-12-13 (modelo de ofertas y mercados, v2).

Este documento reúne el contexto y las decisiones discutidos con el dueño del producto. «Decisiones acordadas» y «Modelo de datos» describen el modelo vigente: ofertas y mercados (v2). El schema real es `convex/schema.ts` y el funcionamiento detallado está en `README.md`. Las secciones con fecha del final son notas de cada cambio.

## Objetivo

Construir un sistema propio para administrar campañas de venta de ebooks mediante landings configurables, checkouts y ofertas adicionales. La referencia conceptual es Impultienda (`impultienda.ar`), según la descripción aportada por el usuario; no se busca replicar su SaaS para terceros.

El sistema es inicialmente para uso personal. Todos los cobros van a una única cuenta de Stripe del dueño. No hay onboarding de vendedores, cuentas de cobro independientes, comisiones de plataforma ni necesidad de Stripe Connect en este alcance.

El panel interno permite configurar las campañas y sus landings. El frontend público obtiene la configuración publicada desde Convex y renderiza la plantilla correspondiente.

## Base técnica existente

- Frontend React/Vite.
- Base de datos y funciones en Convex.
- Frontend desplegado en Convex Static Hosting.
- Autenticación existente mediante Better Auth.
- El modelo de negocio está en `convex/schema.ts`; las funciones, en los módulos de `convex/`.
- Conservar las integraciones de autenticación y hosting de la base; seguir `AGENTS.md`, `README.md` y `STYLE_GUIDE.md` al implementar.

## Decisiones acordadas

### Oferta y mercados

Una **oferta** es lo que se vende: un ebook (o una app) principal con sus bonos, sus extras y su producto de post-compra. Se arma una sola vez: productos, descuentos, Meta Pixel, landing, quiz y textos del checkout. No es una tienda general con muchos productos principales independientes.

Una **tienda** es esa oferta en un mercado, que es un idioma, con su dirección pública, su estado y sus precios en USD. El idioma de una tienda no cambia y la moneda no se elige (a cada visitante se le muestra y se le cobra en la de su país); para vender en otro idioma se abre otro mercado de la misma oferta.

La separación conceptual clave es:

- **Producto:** qué se entrega.
- **Oferta:** qué se vende junto y cómo se presenta: productos con su lugar, descuentos, landing, quiz y checkout. Se escribe en un idioma original, el de su primer mercado, que no cambia.
- **Tienda o mercado:** dónde se vende (idioma, moneda, dirección) y a qué precio.
- **Traducción:** lo que la oferta dice en cada otro idioma en que vende.

En la v1 la oferta vivía dentro de `stores` («tienda = campaña = una oferta principal») y cada tienda repetía productos, landing y textos. La v2 la pasó a la tabla `offers` para vender lo mismo en varios idiomas y monedas sin duplicar el contenido.

### Productos por oferta, con un lugar cada uno

Cada producto pertenece a una sola oferta; no hay un catálogo compartido entre ofertas. Principal, bonos, extras y post-compra se muestran como grupos distintos, pero son la misma tabla `products` con un lugar (`role`). No crear tablas separadas por lugar.

- **Principal** (`main`, uno por oferta): el ebook o la app que se vende.
- **Bono** (`bonus`, hasta 20): recurso incluido de regalo; no tiene precio cobrable, solo un valor informativo.
- **Order bump / extra previo al pago** (`upsell`, hasta 10): extra opcional con precio propio. Se suma al cobro inicial.
- **Oferta post-compra** (`post_purchase`, uno por oferta): extra ofrecido después del primer pago, con un segundo checkout normal.

Un producto es de tipo `e-book` (entrega documentos o enlaces) o `app` (una web-app alojada afuera: entrega un link y decide quién entra consultando si ese email compró la oferta).

Los precios pertenecen a cada tienda, no al producto: la misma oferta se vende a precios distintos en cada mercado. Cambiar un precio o una landing no duplica el ebook.

### Entregables por idioma

Los entregables de un ebook son documentos subidos o enlaces externos: una lista `{ title, url, kind }` por idioma (`files[{ language, deliverables }]`). El comprador recibe los del idioma de la tienda donde compró. Una app entrega un único link, igual en todos los idiomas.

Después del pago confirmado, al comprador se le muestran los links en pantalla y, con Resend configurado, también le llegan por email. No hay biblioteca de comprador.

Los links no se incluyen en las respuestas públicas de la landing. Se muestran con el `session_id` de Stripe de la compra, solo mientras el servidor tiene el pago confirmado.

Limitación conocida: una vez entregado un link externo, su posibilidad de compartirse depende de los permisos del servicio de destino.

### Usuarios internos

- Los roles previstos son `admin` y `user`.
- Ambos conceptos corresponden a personas que acceden al panel para gestionar campañas; `user` no significa comprador.
- El sistema es para el dueño por ahora. No construir una matriz compleja de permisos, equipos, organizaciones o aislamiento multiempresa.
- Mantener autenticación y control básico de acceso al panel y a las funciones privadas. Simplificar permisos no significa exponer funciones administrativas públicamente.
- La política de acceso inicial y la diferencia concreta entre los dos roles quedan pendientes. No otorgar administración automáticamente por registrarse.
- Los compradores se representan con sus datos de compra; no se exige que creen una cuenta interna.

### Landings y publicación

- Usar plantillas con campos y secciones configurables.
- No construir un editor visual libre en esta primera etapa.
- Persistir en Convex los parámetros necesarios para renderizar cada landing: plantilla, textos, imágenes, secciones y opciones de estilo.
- La landing clásica y el quiz son de la oferta: se escriben una vez, en su idioma original, y cada tienda los muestra en el suyo. Los textos que escribió el vendedor se traducen al abrir un mercado en otro idioma y al publicar cambios; los textos por defecto siguen solos el idioma de cada tienda. La landing custom es HTML pegado, uno por idioma.
- Configurar dirección pública mediante dominio/subdominio y ruta, según se termine de definir.
- Incluir configuración de Meta Pixel; el alcance exacto de los eventos sigue pendiente.
- La propuesta es separar borrador y contenido publicado para que una edición no altere inmediatamente una campaña activa.
- Guardar un hostname no configura por sí solo DNS, certificados o routing: esa parte de la infraestructura debe validarse antes de prometer publicación automática.

### Stripe y precios dinámicos

- Todos los pagos van al Stripe del dueño.
- No depender de `priceId` preconfigurados para fijar el precio de cada oferta.
- El backend obtiene los precios desde la configuración comercial de Convex y calcula el total según el principal y los extras seleccionados.
- La propuesta de integración usa importes dinámicos mediante `price_data` al crear el checkout de Stripe.
- El navegador comunica qué quiere comprar; no decide el importe final ni confirma que un pago fue exitoso.
- Guardar una copia de los importes y la moneda al crear la compra. Una edición posterior de la tienda no cambia una compra ya iniciada ni histórica.
- Confirmar pagos mediante eventos verificados de Stripe y controlar duplicados. La redirección a la pantalla de éxito no basta para habilitar entregables.
- La implementación deberá contemplar reintentos sin generar cobros u órdenes duplicados por la misma operación.

### Post-compra simplificado

No se necesita post-compra de un clic ni guardar/reutilizar tarjetas como requisito inicial. La oferta adicional se paga mediante otro checkout normal.

Flujo propuesto:

1. El visitante abre una landing.
2. Compra el principal con sus bonos y los extras seleccionados.
3. El backend confirma el primer pago y habilita sus links.
4. Se presenta una oferta adicional, si está configurada.
5. Si la acepta, inicia un segundo checkout y realiza otro pago.
6. Al confirmarse ese pago, se habilitan los entregables adicionales.

El diagrama original incluía una alternativa al rechazar la oferta post-compra. Se conserva como posibilidad pendiente de definir: todavía no está decidido si será otra oferta, un descuento o solo la continuación a la pantalla final.

## Modelo de datos

El schema real es `convex/schema.ts`; esta tabla resume la responsabilidad de cada registro.

| Tabla | Responsabilidad | Contenido orientativo |
| --- | --- | --- |
| `offers` | Lo que se vende, armado una vez | Nombre, idioma original (`sourceLanguage`), post-compra (activación y descuento), downsell, Meta Pixel (`tracking.metaPixelIds`) y textos de compra borrador/publicados. |
| `products` | Productos de una oferta | `offerId`, tipo (`e-book` o `app`), lugar (`role`) y orden, nombre, descripción, portada, textos por idioma, archivos por idioma (`files`) o link de la app (`appUrl`). |
| `stores` | La oferta en un mercado | `offerId`, idioma, moneda, estado, subdominio, tabla de precios (`prices`) y checkout abierto por separado. |
| `landings` | Presentación de la oferta | `offerId`, plantilla y contenido borrador/publicado. Una fila clásica y una de quiz por oferta; la custom, una por idioma. |
| `translations` | Lo que la oferta dice en otro idioma | Una fila por oferta e idioma: textos y medios que reemplazan a los originales, buscados por el hash del original. |
| `orders` | Compra con sus productos incluidos | Tienda, oferta, landing de origen, idioma de la tienda, datos del comprador, estado, moneda, totales y array `items` con copia de lo comprado. |
| `transactions` | Cobros y entregas | Orden, estado del cobro, importe, moneda, referencias de Stripe y array `deliveries` con los links asociados. |
| `webhookEvents` | Procesamiento idempotente de eventos | Identificador del evento Stripe, tipo y estado de procesamiento. |

No se creó la tabla `users`: el acceso al panel sale de `ADMIN_EMAILS`. Visitas, sesiones de quiz, totales de Meta Ads, soporte y emails de recuperación tienen sus propias tablas, todas por tienda.

### Cómo se reparte la configuración

```text
offer
  name
  sourceLanguage
  postPurchase
    enabled
    downsellPercent
  downsell
    enabled, percent, textos y video
  tracking
    metaPixelIds
  purchaseDraft / purchasePublished

product (de una oferta)
  type: e-book | app
  role: main | bonus | upsell | post_purchase
  position
  name, description, coverUrl
  texts por idioma
  files[] por idioma  |  appUrl

store (un mercado de la oferta)
  offerId
  language
  currency
  status
  subdomain
  prices[]
    productId
    price      lo que se cobra; un bono no tiene
    reference  precio tachado, o valor del bono
```

### Órdenes con items embebidos

Por decisión del usuario, unificar `orders` y `orderItems`: los productos comprados se guardan dentro de `orders.items`, sin tabla `orderItems` independiente.

Cada item debe conservar una copia de los datos relevantes de la venta: referencia al producto, nombre, función comercial y precio aplicado. Los bonos también deben quedar registrados como parte de lo adquirido, aunque no tengan importe cobrable.

No reconstruir una compra histórica desde los precios o bonos actuales de la tienda.

Para el segundo checkout post-compra se propone crear una segunda orden con `parentOrderId` apuntando a la compra inicial. Así, el rechazo, abandono o fallo del segundo pago no invalida lo ya comprado.

### Cobros y entregas unificados

Por decisión del usuario, no crear `payments` y `entitlements` por separado. La propuesta es una tabla `transactions`, presentada en el panel como **Cobros y entregas**.

```text
transaction
  orderId
  status
  amount
  currency
  stripeCheckoutSessionId
  stripePaymentIntentId
  deliveries[]
    title
    url
```

Los entregables de esa transacción solo se muestran cuando el servidor confirma el pago correspondiente. Registrar referencias de Stripe y estados no implica almacenar datos de tarjeta.

Queda por precisar el tratamiento de reintentos, reembolsos y cambios posteriores en los links entregados. No asumir que todas las transacciones están pagadas ni que cada evento recibido representa un nuevo cobro.

## Alcance inicial y límites

Incluido en el diseño inicial:

- Panel personal para gestionar campañas.
- Productos por oferta, con entregables por idioma.
- Una oferta con un producto principal, vendida en uno o más mercados (uno por idioma).
- Bonos y extras configurables por oferta, con precios por tienda.
- Landings basadas en plantillas.
- Checkout con precios calculados en backend y cobro en Stripe propio.
- Entrega de links en pantalla después de confirmar el pago.
- Post-compra mediante un segundo checkout normal.
- Configuración de Meta Pixel.

Fuera del alcance inicial:

- SaaS para terceros, suscripciones de vendedores o comisiones de plataforma.
- Stripe Connect o distintas cuentas Stripe por tienda.
- Roles y permisos avanzados, equipos u organizaciones.
- Editor visual libre de páginas.
- Almacenamiento propio de ebooks o sistema de descargas de archivos.
- Biblioteca de comprador y entrega automática por email.
- Post-compra obligatorio de un clic.
- Tablas independientes `orderItems`, `payments` o `entitlements`.

## Decisiones cerradas para la v1 (2026-11-15)

- Acceso al panel: lista de emails en `ADMIN_EMAILS`. No se creó la tabla `users`; el rol `user` no tiene uso todavía.
- Checkout: Stripe Embedded Checkout dentro del sitio.
- Dirección pública: cada landing tiene un subdominio (`<subdominio>.<dominio base>`), con la ruta `/l/<subdominio>` operativa sin DNS adicional. La dirección por subdominio requiere configurar DNS y dominio en el hosting; no asumir soporte wildcard.
- Acceso a links: solo con el `session_id` de Stripe de la URL de retorno.
- Asumido sin confirmar: moneda por tienda, una landing y una plantilla por tienda, varios extras con checkbox, rechazo del post-compra sin alternativa, pixel con `PageView`/`InitiateCheckout`/`Purchase`, reembolso total oculta los links.
- El editor de landing permite configurar hero, beneficios, puntos de dolor y prueba social (testimonios); preguntas frecuentes, garantía y color ya existen en el modelo y la plantilla, sin controles.

## Preguntas pendientes para continuar el plan

No reabrir las decisiones confirmadas salvo que aparezca un requisito incompatible. Los siguientes puntos todavía no están definidos:

1. Forma de habilitar el acceso del dueño al panel y diferencia mínima entre `admin` y `user`.
2. Moneda inicial y si se necesitan distintas monedas por campaña.
3. Formato de dominios, subdominios y rutas; configuración real de DNS/hosting.
4. Cantidad de landings por campaña y primeras plantillas/campos disponibles.
5. Modalidad visual de checkout: redirección a Stripe o integración dentro del sitio.
6. Cantidad de extras y reglas simples de selección.
7. Comportamiento del fallback al rechazar la oferta post-compra.
8. Eventos de Meta Pixel necesarios y atribución que se desea conservar.
9. Datos mínimos del comprador y acceso seguro a la pantalla de links, incluyendo la posibilidad de volver a abrirla.
10. Tratamiento de reembolsos, reintentos y actualización de links para compradores anteriores.

## Secuencia sugerida de trabajo

1. Cerrar las decisiones pendientes que afectan al primer flujo de venta.
2. Definir el schema de Convex, validadores, índices y estados del flujo.
3. Implementar catálogo y configuración de campañas en el panel.
4. Implementar plantillas, borrador/publicación y resolución de URLs.
5. Integrar cálculo de precios, órdenes, Stripe y procesamiento de webhooks.
6. Implementar pantalla de entrega y checkout adicional post-compra.
7. Incorporar tracking y verificar el flujo completo, incluidos fallos y eventos duplicados.

## Referencias

- Contexto funcional: conversación con el dueño y diagrama compartido el 2026-11-15.
- [Relaciones mediante IDs en Convex](https://docs.convex.dev/database/document-ids).
- [Creación de Checkout Sessions en Stripe](https://docs.stripe.com/api/checkout/sessions/create).
- [Webhooks de Stripe](https://docs.stripe.com/webhooks).

Este documento no implica que los flujos descritos se hayan probado con servicios reales ni desplegado.


## Panel por oferta y mercado (15/11/2026, actualizado con la v2)

- El sidebar elige la oferta y lista sus mercados. La URL identifica dónde se está: `/panel/ofertas/:offerId` para la oferta y `/panel/tiendas/:storeId` para una tienda. Cambiar de mercado conserva la sección.
- Secciones de la oferta: inicio y mercados, productos, landing y quiz, checkout, idiomas, oferta post-compra, downsell y configuración. Landing, quiz y checkout abren su editor en el mercado del idioma original.
- Secciones de la tienda: inicio (links de landing, quiz y checkout con copiar/abrir, y actividad), precios, analíticas, landings, checkout, contactos, cobros, checkouts fallidos, soporte y configuración.
- **Landing:** el contenido se guarda en `landings.draft` y pasa a `published` al publicar, para todas las tiendas de la oferta. Sin contenido, las secciones opcionales no se muestran.
- **Oferta y precios:** los productos con su lugar y los descuentos están en la oferta; los precios, en la tabla de cada tienda. El editor de landing y el checkout muestran esa misma oferta, sin copiar importes al contenido de la landing.
- Lo que una tienda vende se resuelve al renderizar (`resolveSale`): actualizar precios o bonos afecta las nuevas visitas y compras sin republicar textos. Los pedidos anteriores conservan su copia histórica.
- Cobros se filtran en servidor por `storeId`, usando el índice `orders.by_store` antes del límite de 100 registros. Los permisos del panel siguen vigentes.
- Tema interno oscuro por defecto con selector persistente; sidebar adaptable a móvil. La plantilla pública y el contenido de vista previa quedan fuera del contenedor del tema interno.


## Template de venta y formulario por secciones (15/11/2026)

Implementación local a partir de la captura de referencia: plantilla fija con bloques claros/oscuros, hero centrado, portada y oferta, bonos, tarjetas de beneficios, problemas, testimonios, resumen, pasos, garantía, FAQ y cierre con CTA fijo. El panel configura el contenido mediante secciones desplegables; no incorpora edición visual libre. El preview en iframe reutiliza el componente público, actualiza sin guardar y deshabilita la compra.

- Nuevos campos opcionales de `landings`: promoción con fecha absoluta, controles de visibilidad, subtítulos, tarjetas estructuradas, capturas de testimonios, pasos, resumen, días de garantía, cierre, barra fija, marca y enlaces legales.
- La oferta conserva la fuente única de precios. Precio de referencia y valores informativos de bonos se configuran en la tienda, se validan en servidor y no se cobran. El formulario abre los enlaces de oferta en otra pestaña para preservar el contenido en edición.
- Compatibilidad: se aceptan strings anteriores en beneficios/problemas y documentos sin los nuevos campos. La publicación de contenido continúa separada del borrador. Cambiar el template compartido cambia la presentación de las landings al desplegar el frontend.
- El contador desaparece al vencer; no cambia automáticamente precios. No se implementaron estadísticas de visitantes/ventas, cupos artificiales ni reseñas inventadas.
- Verificación local: 43 pruebas, compilación de producción y TypeScript de módulos Convex modificados. Navegador con fixtures temporales sin datos persistidos: desktop/móvil, preview en vivo, agregar/quitar tarjetas, borrador/publicación simulados, error de guardado conservando texto, FAQ, CTA y contenido vacío. Las pruebas de backend sí ejecutan las mutations con Convex Test. No se verificó pago real ni sesión autenticada cloud; no se desplegó esta actualización.
- Publicación pendiente: desplegar frontend y backend juntos para habilitar los nuevos campos en el entorno cloud.


## Sidebar por secciones (15/11/2026, actualizado con la v2)

Arriba están el acceso a Recursos globales y el selector de oferta. Con una oferta elegida, la navegación se agrupa en Oferta y Mercados y, al entrar a una tienda, suma Tienda, Experiencia de compra y Gestión, con encabezados. Sin ofertas, «Crear mi primera oferta» lleva directamente al formulario de alta.

## Actividad y contador simulados en checkout (15/11/2026)

Por corrección explícita del usuario, el checkout usa temporalmente números aleatorios, sin contar sesiones reales: 2–15 personas, cambiando cada 15 segundos. El contador empieza entre 8:01 y 14:59, baja según el reloj y conserva el vencimiento por tienda/pestaña al recargar. Al llegar a cero se queda en 00:00; no cambia importes ni bloquea Stripe. Se muestra también sin extras. La fuente está aislada en checkoutSignals.js y CheckoutSignals.jsx para conectarla después. El panel informa la simulación; el antiguo ajuste liveVisitors y los endpoints reales se conservan, pero no se usan en esta interfaz.

Verificado localmente: 62 pruebas pasan, build correcto (advertencia existente de bundle mayor a 500 kB), revisión en escritorio y celular con fixture temporal, contador persistente al recargar y caso sin extras. Sin pago real ni despliegue.


## Downsell del producto principal y de la post-compra (15/11/2026)

Pedido por el dueño con Impultienda como referencia. Cierra la pregunta pendiente 7 (alternativa al rechazar la post-compra).

- **Producto principal:** `offers.downsell` (opcional) guarda activación, descuento porcentual entero (1–90) y los textos del cartel y de la página. El primer «atrás» en la landing o el checkout abre el cartel una vez por pestaña; al aceptar se abre `/oferta` con el principal y sus bonos, sin extras. El popup de salida por mouse sigue existiendo aparte.
- **Post-compra:** `offers.postPurchase.downsellPercent` (opcional). Al responder «No, gracias» se muestra una vez el mismo producto con descuento; un segundo rechazo lo oculta.
- El navegador solo envía `downsell: true`; el servidor calcula el importe (`discounted` en `convex/lib/pricing.ts`, redondeo a la unidad mínima de la moneda) y marca la orden con `downsell`, visible en Cobros y entregas. Quien conozca la dirección `/oferta` puede comprar con descuento sin pasar por el cartel: el descuento es público mientras esté activado.
- Verificado localmente: 83 pruebas (incluye `test/downsell.test.js`), build y TypeScript de los módulos Convex modificados. No se probó en navegador ni con pago real, y no se desplegó. Falta revisar en navegador real el cartel al volver atrás (escritorio y celular).
- Publicación: desplegar frontend y backend juntos. Los campos nuevos son opcionales; no requiere migraciones.



## Ajuste a referencias y checkout en español (15/11/2026)

Solicitud: resolver las diferencias visuales/funcionales detectadas frente a las capturas, conservando español. La landing incorpora Nunito Sans para títulos, degradados, emojis, carrusel manual de testimonios, métricas configurables, estrellas, cupos informativos, espectadores simulados, frase de cierre, pasos conectados y ahorro/precio tachado en el CTA fijo. Sin métricas/cupos cargados, esos indicadores se ocultan. El panel configura los nuevos campos, con validación y borrador/publicación; no se copiaron los testimonios ni las cifras de la referencia a datos reales.

Landing y checkout comparten el contador por visita de 8:01–14:59; también se puede seleccionar fecha absoluta. La vista previa no consume el contador real. Checkout en español con datos personales visibles desde el inicio, medios de pago cargados automáticamente con Stripe Elements/Checkout Sessions, botón azul, precios en español y enlaces legales compartidos. Los extras conservan los datos ingresados, preparan la sesión correspondiente y quedan bloqueados durante confirmación. La confirmación compara importe/moneda con Stripe. Tarjetas y contacto se transmiten directamente a Stripe; no se guardan en sessionStorage. La integración embebida de post-compra/downsells se conserva. Crear la sesión anticipadamente genera una orden pendiente, nunca una venta confirmada.

Validación local: 89 pruebas, compilación y chequeo TypeScript del backend. Fixture temporal aislada con revisión en 1280px/390px: carrusel, contador compartido, selección de extras, actualización de importes, persistencia de datos y checkout sin extras. Pagos sin claves permanecen deshabilitados; no se hizo un pago real. Frontend y backend deben desplegarse juntos; no se desplegó esta actualización.


## Productos de la oferta y precios por tienda (15/11/2026, actualizado con la v2)

Los productos se gestionan en `/panel/ofertas/:offerId/productos`, agrupados por lugar: principal, bonos, extras y post-compra. Cada tienda les pone precio en `/panel/tiendas/:storeId/precios`, con un único guardado: precio y precio tachado del principal y de cada extra, valor de referencia de cada bono y precio de la post-compra. Un extra o un producto de post-compra sin precio no se ofrecen en esa tienda. Los cambios de precio se aplican sin volver a publicar.
