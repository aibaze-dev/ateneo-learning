# Idiomas y monedas de Ateneo

## Cómo vender en otro idioma

Una oferta se arma una sola vez, en el idioma de su primer mercado: ese es su idioma original. Para venderla en otro idioma no se clona nada ni se cambia la tienda que ya existe: se abre otro mercado desde la oferta. Un mercado es una tienda de esa oferta en un idioma, con su dirección, sus precios, su quiz y su landing custom. Una oferta tiene un mercado por idioma, y el idioma de una tienda no se cambia después.

La moneda no se elige: todas las tiendas cargan sus precios en USD (la moneda de `src/config/businessData.json`) y a quien visita desde otro país se le muestra y se le cobra en la suya. Ver «Monedas: cobro en la moneda del visitante».

1. **Abrí el mercado.** Elegí el idioma y el subdominio desde el inicio de la oferta. El checkout es de la oferta, así que ya está disponible. Para vender, el mercado necesita dirección, precios, archivos, las fichas de productos traducidas y una puerta de entrada: su landing custom, su quiz o el checkout abierto solo.
2. **Completá la ventana que se abre.** Apenas se crea el mercado aparece una ventana. Muestra en qué paso va la traducción (primero el checkout y los productos, después el quiz) y cuánto tiempo lleva; puede tardar unos minutos y no hay que cerrarla. Mientras tanto, pide el precio del producto principal (en USD) que vino del mercado original, para confirmarlo o cambiarlo.
3. **Revisá el quiz del mercado.** Si el mercado original tiene quiz, el nuevo recibe una copia traducida. Queda publicada si el original está publicado y todos los textos volvieron traducidos; si no, queda en borrador para terminarla. Desde ahí es de este mercado: se edita y se publica en sus Landings, y los cambios del original no le llegan. La pantalla del quiz tiene un botón para volver a crearlo desde el original; reemplaza lo que hayas editado.
4. **Cargá los demás precios** de esa tienda (bonos, extras y post-compra).
5. **Cargá el archivo de cada ebook en ese idioma**, en Productos.
6. **Revisá la traducción** en Idiomas y en la vista previa del checkout (Oferta → Checkout, eligiendo el mercado).
7. **Subí la landing custom de ese idioma**, si el mercado usa una. Es HTML propio de cada mercado y no se traduce.
8. **Definí la dirección** desde la Configuración del mercado, si no la cargaste al abrirlo. El inicio de la oferta lista lo que le falta a cada mercado; cuando no le falta nada, vende. Si querés revisarlo con calma antes, pasalo a borrador mientras tanto y activalo al terminar.
9. **Probá.** Hacé un pago de prueba por medio previsto, incluidos los casos de descuento y post-compra. Verificá que el importe coincida con la orden, que lleguen los correos en el idioma de la tienda con el archivo de ese idioma, y que se pueda responder desde soporte.

## Qué se traduce solo

Al abrir un mercado en otro idioma, se traducen con Claude:

- del checkout de la oferta: los beneficios de la post-compra, el título de su video y la marca;
- los textos del downsell;
- el nombre y la descripción de cada producto;
- el quiz, una sola vez: el mercado recibe una copia traducida del quiz del mercado original, que después se edita por separado.

Los botones, avisos, instrucciones y errores de `/checkout`, `/oferta`, `/post-purchase` y los pop-ups de compra no se traducen ni se editan: salen del catálogo del idioma de cada mercado (`shared/locales`). Stripe sigue ese idioma o usa inglés cuando no lo admite.

La devolución del dinero de por vida se comunica en el idioma del mercado, también para compras antiguas. Revisá los textos propios de cada landing, quiz y política enlazada para retirar plazos anteriores. El nombre del cargo se conserva literalmente y solo debe completarse si coincide con el que muestra el banco. El resumen muestra la moneda y el total de la compra. El botón principal se traduce sin el precio. El editor usa la moneda base para simular el pago.

En **Oferta → Checkout** elegí un mercado para la vista previa. «Publicar checkout» aplica el checkout a todos los mercados; antes traduce lo que falte, y no publica si a algún mercado le queda un texto sin traducir. La opción de abrir el checkout sin landing ni quiz se decide en el inicio de cada mercado.

No se traducen:

- **La landing custom.** Es HTML subido por el agente o pegado: cada mercado tiene la suya. Mientras un mercado no tenga la suya publicada, su dirección muestra su quiz o, si está activado, el checkout solo.
- **El quiz después de creado.** La pantalla Idiomas no lo incluye: los cambios se hacen en el quiz de cada mercado.
- **Las portadas.** Cada producto puede tener la suya en cada idioma, desde su ficha. Un idioma sin portada propia muestra la del idioma original.
- **Los archivos y las apps.** Cada ebook necesita su archivo en cada idioma; una app usa el mismo link en todos.
- **Los videos y los enlaces.** Se muestran los originales, salvo que cargues una versión para ese idioma en Idiomas.
- **Marcas y nombres propios**, y los marcadores entre llaves como `{nombre}`. Una traducción automática que cambia un marcador se descarta.

El color del checkout se define en Oferta → Checkout y vale para todos los mercados.

Cuando agregás o modificás un producto, se traducen los campos pendientes para los mercados que lo ofrecen. Se respetan las correcciones manuales. Hasta completar la nueva ficha, se usa la última traducción válida. El mercado necesita el principal y los bonos traducidos para empezar a vender. Si ya vendía y agregás un bono, se mantiene el paquete anterior hasta que esté listo.

La traducción necesita `ANTHROPIC_API_KEY` en Convex. Sin ella el mercado se abre igual y sus textos quedan pendientes.

## La pantalla Idiomas

Está en el menú de la oferta (`/panel/ofertas/:offerId/idiomas`). Tiene una pestaña por cada idioma en que la oferta vende además del original. El menú muestra cuántos textos faltan traducir, y el inicio de la oferta lo indica en cada mercado.

- **Pendientes.** Revisá qué fichas faltan y usá «Traducir lo pendiente» para reintentar. El checkout mantiene la última ficha completa de cada producto mientras se traduce.
- **Textos.** El original a la izquierda y lo que ve el comprador a la derecha. Se guarda al salir de cada campo. Hay filtros («Sin traducir», «Corregidos a mano») y búsqueda.
- **Correcciones a mano.** Lo que corregís queda marcado y la traducción automática no lo reemplaza. Tiene que conservar los marcadores entre llaves del original. Si vaciás el campo, el texto vuelve a quedar pendiente. Si después cambiás el texto original, es un texto nuevo: se traduce otra vez y la corrección anterior no se le aplica.
- **Videos y enlaces.** Cargá una versión solo de los que cambian con el idioma: un video hablado, los términos legales. Vacío usa el original.

## Portada, textos y archivos por idioma

En **Productos → Editar**, la ficha tiene una pestaña por cada idioma en que la oferta vende. Cada pestaña reúne lo de ese idioma: la portada, el nombre, la descripción y, en un ebook, sus archivos (documentos o enlaces, hasta 30). No hay textos generales aparte: el idioma original de la oferta es la primera pestaña, y de ahí salen las traducciones. Con «Preparar otro idioma» podés dejar listos la portada, los textos y el archivo de un idioma antes de abrir su mercado. El comprador recibe los archivos del idioma de la tienda donde compró. Una app no tiene archivos: entrega su link, el mismo en todos los idiomas.

Una tienda no vende mientras algún producto que entrega (el principal, los bonos y los que tienen precio en esa tienda) no tenga archivo en su idioma: aunque esté activa, no es pública hasta completarlo.

## Precios por mercado

Cada tienda tiene su tabla en **Precios**, en USD:

- producto principal: precio (obligatorio para vender) y precio tachado opcional, que tiene que ser mayor al precio;
- extras: precio y precio tachado opcional. Un extra sin precio no se ofrece en esa tienda;
- bonos: valor de referencia opcional. Es informativo y nunca se cobra;
- post-compra: precio y precio tachado opcional, mayor al de venta. Sin precio de venta, esa tienda no muestra la oferta post-compra.

Cada mercado tiene sus propios precios, así que el mismo producto puede costar distinto en cada idioma. Un mercado nuevo arranca con la tabla del mercado original copiada; desde ahí es suya, y un cambio de precio en el original no llega a los mercados ya abiertos. Los descuentos de downsell son porcentajes de la oferta y valen para todos sus mercados. Los cambios de precio se aplican sin volver a publicar. El quiz de un mercado puede llevar su propio precio tachado, en USD; sin él usa el del producto principal de la tabla.

## Monedas: cobro en la moneda del visitante

Ateneo le muestra y le cobra a cada visitante en la moneda de su país, con un precio que calcula él mismo. No se usa Adaptive Pricing de Stripe: la sesión de pago se crea directamente en esa moneda.

- **País.** El navegador le pregunta a `https://api.country.is/` una vez por pestaña, apenas carga la tienda. Va desde el navegador porque ese servicio limita los pedidos por IP. Si falla (pasa con algunas VPN) o no contesta en 1,5 segundos, se le pregunta también a `https://ipwho.is/` y vale la primera respuesta. Ese es solo el respaldo: su límite gratis, 1.000 pedidos por día, se cuenta por dominio y lo comparten todos los visitantes. Si a los 3 segundos ninguno respondió (un bloqueador, sin conexión), ese visitante ve y paga en USD.
- **Cotización.** `convex/crons.ts` pide todos los días a las 00:00 UTC todas las cotizaciones a [Frankfurter](https://frankfurter.dev) y las guarda en `fxRates`. Para cargarlas a mano (la primera vez después de un deploy, por ejemplo): `npx convex run fx:refresh`. Si Frankfurter falla, quedan las del último día bueno; con más de 7 días se cobra en USD.
- **Monedas cobrables.** En la misma tarea se le pregunta a Stripe en qué monedas puede cobrar la cuenta (`country_specs`). Solo se usan esas; sin esa lista, o para un país cuya moneda no está, se cobra en USD. Las monedas de tres decimales (dinares) tampoco: redondear a la unidad se come demasiado del precio. Ni las muy débiles, donde un pedido de US$ 500 ya supera el máximo que Stripe cobra por operación (el som uzbeko, por ejemplo).
- **Precio.** El de la tienda en USD × la cotización del día, **redondeado para abajo y sin decimales**. Sin recargo. Cada producto se convierte por separado y el total es la suma de lo que se ve. Lo que tiene precio nunca queda en cero: cuesta al menos una unidad. Un pedido que supere el máximo de Stripe en esa moneda se cobra en USD. Los descuentos (downsell, post-compra) se aplican al precio en USD y después se convierte. La regla está en `shared/local-prices.js` y la usan igual las páginas y el servidor.
- **Qué ve el comprador.** El mismo número en el quiz, la landing custom, el checkout, `/oferta`, la post-compra, el recibo y su tarjeta. El visitante de EE.UU., o aquel cuyo país no se pudo saber, ve USD con centavos.
- **Quién decide.** El navegador solo dice la moneda; los importes los calcula el servidor al abrir la orden. Si la cotización cambia entre que se mostró y que se cobra, el checkout avisa que el precio cambió.
- **Qué guarda la orden.** `orders` y `transactions` quedan en la moneda en que se pagó. `orders.base` guarda el precio en USD y la cotización usada: las cotizaciones no se conservan, así que es lo único que permite reconstruirlo. La post-compra se cobra en la misma moneda que la compra principal. Discord muestra el precio base en USD en el título y lo pagado en el detalle. Pushover muestra lo pagado y, si la moneda es otra, el precio en USD entre paréntesis.
- **Lo que se recibe.** Stripe convierte cada cobro a USD al liquidar y descuenta su comisión de conversión. Como no hay recargo y el precio se redondea para abajo, lo que llega es algo menos que el precio en USD; en monedas fuertes (euro, libra, franco) el redondeo puede restar hasta ~4% de un precio de US$ 19.
- **Analíticas.** La facturación se separa por moneda. El ROAS en USD cuenta solo las ventas en USD; la vista en USD de todo queda pendiente.
- **Reembolsos.** Se hacen en Stripe, en la moneda en que se pagó.
- **Landing custom.** Los precios salen de `{{price}}`, `{{original_price}}`, `{{savings}}` y `{{currency}}`; cualquier otro importe se escribe `{{amount:17}}` para que se convierta igual. Un importe tipeado a mano queda como está. La página espera hasta 3 segundos a saber la moneda antes de mostrarse, con la pantalla de carga de la tienda mientras tanto; si no llega, se muestra en USD y no cambia después (cambiarla recargaría la página).
- **Quiz.** Se convierte la tarjeta de precio. Un importe que el vendedor haya escrito en el texto de un paso queda como está.
- **Panel.** Precios y vistas previas siguen en USD.

### Formato de los importes

Los importes siguen las [reglas por moneda de Stripe](https://docs.stripe.com/currencies); `shared/currencies.js` tiene cómo se cuentan y se escriben las monedas más usadas. Se comprueban por separado el máximo de cobro del carrito con todos los extras y el de la post-compra. Los mínimos y las restricciones propios de cada medio de pago y de la liquidación requieren una prueba con la cuenta.

### En Stripe

- Apagar Adaptive Pricing (Settings → Payments → Adaptive Pricing), en prueba y en live. El código ya crea cada sesión con la conversión de Stripe desactivada (`adaptive_pricing[enabled]: false`).
- El webhook compara el importe y la moneda del cobro con los de la orden; si no coinciden, la orden queda en «Revisar cobro».

### Prueba antes de producción

Las pruebas automáticas simulan Stripe, así que un pago real en otra moneda se prueba a mano en el entorno de desarrollo:

1. Desplegar y cargar las cotizaciones (`npx convex run fx:refresh`). El resultado dice cuántas monedas confirmó Stripe.
2. Verse como otro país: con VPN, o guardando el país a mano en el navegador (`sessionStorage.setItem('visitor_country', 'MX')` y recargar).
3. Recorrer quiz o landing custom → checkout → pago con tarjeta de prueba, en dos o tres monedas (una sin decimales, como JPY o CLP). El precio tiene que ser el mismo en todas las pantallas, la orden tiene que quedar **pagada** en esa moneda y el recibo llegar en ella.
4. Repetir con la oferta con descuento y la de post-compra.
5. Mirar en Stripe cuánto llegó en USD por cada pago, para conocer la comisión de conversión real.

## Matriz de idiomas

Hay 42 idiomas de tienda: los 5 iniciales y 37 agregados en cinco etapas. Quedaron fuera las dos variantes de chino, árabe, hebreo y urdu.

La columna Stripe indica el idioma del formulario de pago según la [lista de Checkout](https://docs.stripe.com/api/checkout/sessions/create#create_checkout_session-locale) (`STRIPE_CODES` en `shared/languages.js`). De los 37 agregados, 26 usan el idioma de tienda y 11 usan inglés en los campos del proveedor. El idioma del formulario de pago no cambia las otras pantallas.

`pnpm test` comprueba en cada idioma que estén todas las claves y que los marcadores coincidan con los del inglés (`test/languages.test.js`). No acredita una transacción real ni una revisión por hablantes nativos.

| Etapa | Idioma | Variante | Stripe | Revisión nativa |
|---|---|---|---|---|
| Base | Español | es | es | Sin cambios |
| Base | Inglés | en-US | en | Sin cambios |
| Base | Portugués | pt-BR | pt | Sin cambios |
| Base | Lituano | lt-LT | lt | Sin cambios |
| Base | Polaco | pl-PL | pl | Sin cambios |
| 1 | Francés | fr-FR | fr | Pendiente |
| 1 | Japonés | ja-JP | ja | Pendiente |
| 1 | Catalán | ca-ES | en | Pendiente |
| 2 | Italiano | it-IT | it | Pendiente |
| 2 | Alemán | de-DE | de | Pendiente |
| 2 | Neerlandés | nl-NL | nl | Pendiente |
| 2 | Finés | fi-FI | fi | Pendiente |
| 2 | Croata | hr-HR | hr | Pendiente |
| 2 | Eslovaco | sk-SK | sk | Pendiente |
| 2 | Griego | el-GR | el | Pendiente |
| 2 | Búlgaro | bg-BG | bg | Pendiente |
| 2 | Esloveno | sl-SI | sl | Pendiente |
| 2 | Letón | lv-LV | lv | Pendiente |
| 2 | Estonio | et-EE | et | Pendiente |
| 3 | Sueco | sv-SE | sv | Pendiente |
| 3 | Danés | da-DK | da | Pendiente |
| 3 | Noruego (bokmål) | nb-NO | nb | Pendiente |
| 3 | Turco | tr-TR | tr | Pendiente |
| 3 | Rumano | ro-RO | ro | Pendiente |
| 3 | Húngaro | hu-HU | hu | Pendiente |
| 3 | Checo | cs-CZ | cs | Pendiente |
| 3 | Ruso | ru-RU | ru | Pendiente |
| 4 | Serbio | sr-RS | en | Pendiente |
| 4 | Ucraniano | uk-UA | en | Pendiente |
| 4 | Macedonio | mk-MK | en | Pendiente |
| 4 | Albanés | sq-AL | en | Pendiente |
| 4 | Islandés | is-IS | en | Pendiente |
| 4 | Armenio | hy-AM | en | Pendiente |
| 4 | Georgiano | ka-GE | en | Pendiente |
| 4 | Kazajo | kk-KZ | en | Pendiente |
| 5 | Coreano | ko-KR | ko | Pendiente |
| 5 | Hindi | hi-IN | en | Pendiente |
| 5 | Bengalí | bn-BD | en | Pendiente |
| 5 | Indonesio | id-ID | id | Pendiente |
| 5 | Malayo | ms-MY | ms | Pendiente |
| 5 | Vietnamita | vi-VN | vi | Pendiente |
| 5 | Tailandés | th-TH | th | Pendiente |

## Pendientes

- **Datos del esquema anterior.** El deployment de desarrollo todavía tiene datos del esquema anterior, que el actual no valida: hay que vaciarlo antes de desplegar.
- **Pantallas del panel.** Las del modelo actual (checkout de la oferta, quiz y landing custom por mercado, apertura de mercados) se verificaron con tests y build, no en un navegador.
- **Pago en otra moneda.** El 2026-12-16 se pagó en rupias (INR) en el entorno de desarrollo, con la tarjeta de prueba india y 3D Secure: la orden quedó pagada en INR por el importe mostrado. De la «Prueba antes de producción» de arriba faltan otras monedas (una sin decimales), el descuento, la post-compra, el recibo y la comisión de conversión.
- **Revisión nativa.** Los textos fijos de los 37 idiomas agregados se corrigieron uno por uno en diciembre de 2026, sin hablantes nativos. Falta esa revisión, primero en los de menor confianza (islandés, armenio, georgiano, kazajo, letón, estonio, macedonio, albanés, bengalí, tailandés, húngaro, finés, danés y noruego): naturalidad, terminología, mensajes de error y contexto comercial, sobre todo en correos y soporte.
- **Servicios externos.** Faltan los cobros de prueba reales con sus webhooks, la entrega de correo, la recuperación, el soporte y la traducción con los proveedores configurados, además de comprobar dispositivos reales, el formulario real de Stripe y los clientes de correo.
