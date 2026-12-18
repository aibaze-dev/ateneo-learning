# Contexto del producto y decisiones

Este documento reúne para qué es el producto y las decisiones acordadas con el dueño que siguen vigentes. No describe la implementación: el modelo de datos es `convex/schema.ts` y el funcionamiento está en `README.md`. No implica que los flujos descritos se hayan probado con servicios reales ni desplegado.

## Objetivo

Un sistema propio para vender ebooks (y apps) con campañas de anuncios: una página de entrada, un checkout con extras y ofertas adicionales, y la entrega después del pago. La referencia conceptual es Impultienda (`impultienda.ar`), según la descripción del dueño; no se busca replicar su SaaS para terceros.

## Para quién es

Uso personal del dueño. Todos los cobros van a una única cuenta de Stripe. No hay onboarding de vendedores, cuentas de cobro independientes, comisiones de plataforma ni Stripe Connect.

Los compradores no tienen cuenta: se representan con los datos de su compra.

## Decisiones vigentes

### Oferta y mercados

- **La oferta se arma una sola vez; cada mercado la vende en un idioma.** La oferta es lo que se vende: un producto principal con sus bonos, sus extras y su producto de post-compra, los descuentos, los Meta Pixel y el checkout. Un mercado es esa oferta en un idioma, con su dirección, su estado y sus precios. Motivo: vender lo mismo en varios idiomas sin duplicar productos ni contenido.
- **Un mercado es solo un idioma.** Una oferta tiene un mercado por idioma y el idioma no se cambia; para vender en otro se abre otro mercado. La moneda no forma parte del mercado.
- **No es una tienda general.** Una oferta tiene un único producto principal, no un catálogo de principales independientes.

### Productos

- **Cada producto pertenece a una sola oferta**; no hay catálogo compartido entre ofertas.
- **Una sola tabla con un lugar por producto** (principal, bono, extra previo al pago, post-compra). No crear tablas separadas por lugar.
- **Dos tipos**: `e-book` (entrega documentos o enlaces) y `app` (una web-app alojada afuera, que entrega un link y decide quién entra consultando si ese email compró la oferta).
- **Portada, nombre y descripción por idioma.** El producto se carga una sola vez, pero cada mercado muestra los de su idioma. Los textos se traducen solos; la portada la sube el vendedor y, si falta, se usa la del idioma original.
- **Los precios son del mercado, no del producto.** La misma oferta puede costar distinto en cada mercado, y cambiar un precio no duplica el producto. Un bono no se cobra: solo tiene un valor informativo.

### Checkout

- **El checkout es de la oferta**: uno solo para todos los mercados, editado y publicado una vez.
- **El vendedor solo guarda lo que decide** (opciones, beneficios y video de post-compra, garantía, marca, enlaces legales y color). Los textos fijos de las páginas de compra no se editan: salen en el idioma de cada mercado.
- **El color del checkout se define en el checkout.** Ni el quiz ni la landing custom lo pintan.
- **Borrador y publicación separados**, para que una edición no altere de inmediato una campaña activa. Vale también para el quiz y la landing custom.

### Entrada a la compra

- **Quiz y landing custom son del mercado.** Cada mercado tiene su quiz y su landing custom, los edita y los publica por separado.
- **El quiz de un mercado nuevo nace como copia traducida del quiz del mercado original** y después es independiente.
- **La landing custom es HTML del vendedor**, armado afuera y subido tal cual. No se traduce ni se edita visualmente en el panel. No hay editor visual libre de páginas.
- **Una sola dirección por mercado**, que muestra la landing custom publicada, si no el quiz publicado, si no el checkout cuando el vendedor lo abrió solo. Motivo: el link de los anuncios no cambia al pasar de una entrada a otra.
- **La dirección es de la tienda** y se define al abrir el mercado o en su configuración. Guardar un quiz o una landing no la cambia.
- **Dirección pública por subdominio**, con la ruta `/l/<subdominio>` operativa sin DNS adicional. Guardar un subdominio no configura DNS, certificados ni routing: esa parte se valida aparte.

### Idiomas y monedas

- **Todo texto que lee el comprador existe en todos los idiomas de tienda** y se muestra en el idioma del mercado. Una tienda, un idioma.
- **Lo que escribe el vendedor en la oferta se traduce** al abrir un mercado en otro idioma y al publicar cambios; las correcciones a mano no se pisan.
- **Los precios se cargan siempre en USD.** A quien visita desde otro país se le muestra y se le cobra en su moneda, con un precio convertido por el sistema: redondeado para abajo, sin decimales y sin recargo. Adaptive Pricing de Stripe se probó y se descartó.

### Stripe y cobro

- **Precios dinámicos**: no depender de `priceId` preconfigurados. El backend toma los precios de Convex y calcula el total según el principal y los extras elegidos.
- **El navegador dice qué quiere comprar; no decide el importe ni confirma el pago.**
- **Se guarda una copia de los importes y la moneda al crear la compra.** Una edición posterior no cambia una compra iniciada ni histórica.
- **Los pagos se confirman por eventos verificados de Stripe**, con control de duplicados. La pantalla de éxito no basta para habilitar la entrega.
- **Checkout dentro del sitio**, con el formulario de pago de Stripe. Los datos de tarjeta nunca pasan por la app.

### Post-compra y descuentos

- **Sin cobro de un clic.** La oferta post-compra se paga con otro checkout normal y es otra orden, hija de la primera. Así, rechazarla, abandonarla o que falle su pago no invalida lo ya comprado.
- **La post-compra es la página, no solo un modal.** Después de pagar, `/post-purchase` vende el producto de post-compra y los entregables van al costado. Sin oferta, la página es solo la de los entregables. Motivo: casi todos cierran el primer modal.
- **Al rechazarla aparece una ruleta con el descuento** (downsell post-compra). Está en la página y no en el modal, para que no se pierda al cerrarlo: después de girar queda detenida en el premio. Por decisión del dueño cae siempre en el mismo premio. Es el número más alto de la rueda y ningún texto dice que el resultado sea al azar.
- **El descuento ganado queda en la compra**, no en el navegador: vale al recargar y desde otro dispositivo.
- **Dos emails a quien no la compró**: a las 24 h con el precio ganado (o la invitación a girar) y a las 48 h con el último descuento. Por eso ningún texto dice que el precio es «solo acá» o que termina al cerrar la ventana. Son promocionales: siempre llevan baja.
- **Downsell del producto principal**: al intentar salir del checkout se ofrece el principal con sus bonos, sin extras, a un porcentaje de descuento. El importe lo calcula el servidor. El descuento es público mientras esté activo: quien conozca la dirección `/oferta` puede comprar con él.

### Órdenes y entrega

- **Los productos comprados se guardan dentro de la orden** (`orders.items`), sin tabla `orderItems`. Cada item conserva una copia de lo vendido; los bonos también quedan registrados. No reconstruir una compra histórica desde los precios actuales.
- **Cobros y entregas en una sola tabla** (`transactions`), presentada en el panel como «Cobros y entregas». No crear `payments` y `entitlements` por separado.
- **Entregables por idioma.** El comprador recibe los del idioma del mercado donde compró. Una app entrega el mismo link en todos.
- **Los links no van en las respuestas públicas.** Se muestran con el `session_id` de Stripe de la compra (el navegador recuerda el último, como atajo), solo mientras el servidor tiene el pago confirmado, y también por email si el envío está configurado. No hay biblioteca de comprador.
- Limitación conocida: una vez entregado un link externo, que se pueda compartir depende de los permisos del servicio de destino.

### Panel y acceso

- **Acceso por lista de emails** (`ADMIN_EMAILS`). No hay tabla de usuarios ni roles; el registro está cerrado. Registrarse nunca otorga administración.
- **Sin matriz de permisos, equipos ni organizaciones.** Simplificar permisos no significa exponer funciones administrativas: toda función privada valida el acceso en el servidor.
- **Las métricas del panel son personas únicas**, no visitas ni sesiones.

### Señales del checkout

Por pedido explícito del dueño, la barra de actividad y los avisos de compra del checkout usan datos simulados; no cuentan sesiones ni ventas reales. No modifican precios ni bloquean pagos.

### Seguimiento

- **Meta Pixel por oferta** mide las páginas, las ofertas vistas, la entrada al checkout, los datos de pago completos y cada pago confirmado. La compra principal y la post-compra cuentan por separado. El envío de compras por Conversions API es opcional por píxel y comparte el ID del navegador para evitar contar dos veces un mismo pago.
- **Atribución por parámetros UTM** guardada en visitas, sesiones de quiz y pedidos.

## Fuera del alcance

- SaaS para terceros, suscripciones de vendedores o comisiones de plataforma.
- Stripe Connect o distintas cuentas de Stripe por tienda.
- Roles y permisos avanzados, equipos u organizaciones.
- Editor visual libre de páginas.
- Biblioteca de comprador.
- Post-compra de un clic.
- Tablas independientes `orderItems`, `payments` o `entitlements`.

## Referencias

- Contexto funcional: conversación con el dueño y diagrama compartido el 2026-11-15.
- [Relaciones mediante IDs en Convex](https://docs.convex.dev/database/document-ids).
- [Creación de Checkout Sessions en Stripe](https://docs.stripe.com/api/checkout/sessions/create).
- [Webhooks de Stripe](https://docs.stripe.com/webhooks).
