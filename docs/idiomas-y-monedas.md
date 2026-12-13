# Idiomas y monedas de Ateneo

## Cómo vender en otro idioma

Una oferta se arma una sola vez, en el idioma de su primer mercado: ese es su idioma original. Para venderla en otro idioma no se clona nada ni se cambia la tienda que ya existe: se abre otro mercado desde la oferta. Un mercado es una tienda de esa oferta en un idioma, con su dirección y sus precios. Una oferta tiene un mercado por idioma, y el idioma de una tienda no se cambia después.

La moneda no se elige: todas las tiendas cargan sus precios en USD (la moneda de `src/config/businessData.json`) y a quien visita desde otro país se le muestra y se le cobra en la suya. Ver «Monedas: cobro en la moneda del visitante».

1. **Abrí el mercado.** Elegí el idioma y el subdominio desde el inicio de la oferta. El diseño del checkout ya está disponible. La venta necesita dirección, precios, archivos, traducciones obligatorias y una landing, quiz o acceso directo habilitado.
2. **Completá la ventana que se abre.** Apenas se crea el mercado aparece una ventana. Si el idioma es nuevo para la oferta, avisa que se está traduciendo (puede tardar uno o dos minutos; no la cierres) y, mientras tanto, muestra el precio del producto principal (en USD) que vino del mercado original, para confirmarlo o cambiarlo, y pide su nombre y su descripción en ese idioma. Los textos que no toques los completa la traducción; los que escribas quedan como los dejaste. Si el idioma ya estaba en la oferta, solo muestra el precio.
3. **Cargá los demás precios** de esa tienda (bonos, extras y post-compra).
4. **Cargá el archivo de cada ebook en ese idioma**, en Productos.
5. **Revisá la traducción** en Idiomas y en la vista previa de la tienda.
6. **Definí la dirección** desde su Configuración. El inicio de la oferta lista lo que le falta a cada mercado; cuando no le falta nada, vende. Si querés revisarla con calma antes, pasala a borrador mientras tanto y activala al terminar.
7. **Probá.** Hacé un pago de prueba por medio previsto, incluidos los casos de descuento y postcompra. Verificá que el importe coincida con la orden, que lleguen los correos en el idioma de la tienda con el archivo de ese idioma, y que se pueda volver a la compra y responder desde soporte.

## Qué se traduce solo

Al abrir un mercado en un idioma que la oferta todavía no tiene, se traducen con Claude:

- los textos editables de la landing clásica, el quiz y los beneficios y el video de post-compra,
- el nombre y la descripción de cada producto.

Los botones, avisos, instrucciones y errores de `/checkout`, `/oferta`, `/gracias` y los popups de compra siempre salen del catálogo del idioma de cada mercado. Stripe sigue ese idioma o usa inglés cuando no lo admite.

En **Oferta → Checkout** elegí un mercado para la vista previa. «Publicar checkout» aplica las opciones a todos los mercados. La opción de abrir el checkout sin landing ni quiz se decide en el inicio de cada mercado.

No se traducen:

- **La landing custom.** Es HTML subido por el agente o pegado: hay una por idioma y se carga desde una tienda de ese idioma. Mientras un idioma no tenga la suya, sus tiendas muestran la landing clásica. El color que la custom del mercado original le da al checkout vale también para los demás mercados, tengan o no su custom, hasta que la landing de ese idioma mande el suyo.
- **Los archivos y las apps.** Cada ebook necesita su archivo en cada idioma; una app usa el mismo link en todos.
- **Las imágenes y los videos.** Se muestran los originales, salvo que cargues una versión para ese idioma en Idiomas.
- **Marcas y nombres propios**, y los marcadores entre llaves como `{nombre}`. Si la traducción automática cambia un marcador, ese texto queda como en el original.

Cuando agregás o modificás un producto, se traducen los campos pendientes para los mercados que lo ofrecen. Se respetan las correcciones manuales. Hasta completar la nueva ficha, se usa la última traducción válida. Un producto sin traducción inicial espera. El mercado necesita el principal y los bonos para empezar a vender. Si ya vendía y agregás un bono, se mantiene el paquete anterior hasta que esté listo.

La traducción necesita `ANTHROPIC_API_KEY` en Convex. Sin ella el mercado se abre igual y sus textos quedan pendientes.

## La pantalla Idiomas

Está en el menú de la oferta (`/panel/ofertas/:offerId/idiomas`). Tiene una pestaña por cada idioma en que la oferta vende además del original. El menú muestra cuántos textos faltan traducir, y el inicio de la oferta lo indica en cada mercado, con «Traducir ahora» y «Revisar».

- **Pendientes.** Revisá qué fichas faltan y usá «Traducir lo pendiente» para reintentar. El checkout mantiene la última ficha completa de cada producto mientras se traduce.
- **Textos.** El original a la izquierda y lo que ve el comprador a la derecha. Se guarda al salir de cada campo. Hay filtros («Sin traducir», «Corregidos a mano») y búsqueda.
- **Correcciones a mano.** Lo que corregís queda marcado y la traducción automática no lo reemplaza. Tiene que conservar los marcadores entre llaves del original. Si vaciás el campo, el texto vuelve a quedar pendiente. Si después cambiás el texto original, es un texto nuevo: se traduce otra vez y la corrección anterior no se le aplica.
- **Imágenes, videos y enlaces.** Cargá una versión solo de los que cambian con el idioma: un video hablado, una imagen con texto, los términos legales. Vacío usa el original.

Todos los mercados de un mismo idioma comparten la traducción.

## Archivos por idioma

En **Productos → Editar**, la ficha tiene una pestaña por cada idioma en que la oferta vende. Cada pestaña reúne lo de ese idioma: el nombre, la descripción y, en un ebook, sus archivos (documentos o enlaces, hasta 30). No hay textos generales aparte: el idioma original de la oferta es la primera pestaña, y de ahí salen las traducciones. Un punto rojo en la pestaña avisa que a ese idioma le falta algo. Con «Preparar otro idioma» podés dejar listos los textos y el archivo de un idioma antes de abrir su mercado. El comprador recibe los archivos del idioma de la tienda donde compró. Una app no tiene archivos: entrega su link, el mismo en todos los idiomas.

Una tienda no vende mientras algún producto que entrega (el principal, los bonos y los que tienen precio en esa tienda) no tenga archivo en su idioma: aunque esté activa, no es pública hasta completarlo.

## Precios por mercado

Cada tienda tiene su tabla en **Precios**, en USD:

- producto principal: precio (obligatorio para vender) y precio tachado opcional, que tiene que ser mayor al precio;
- extras: precio y precio tachado opcional. Un extra sin precio no se ofrece en esa tienda;
- bonos: valor de referencia opcional. Es informativo y nunca se cobra;
- post-compra: precio. Sin precio, esa tienda no muestra la oferta post-compra.

Cada mercado tiene sus propios precios, así que el mismo producto puede costar distinto en cada idioma. Un mercado nuevo arranca con la tabla del mercado original copiada; desde ahí es suya, y un cambio de precio en el original no llega a los mercados ya abiertos. Los descuentos de downsell son porcentajes de la oferta y valen para todos sus mercados. Los cambios de precio se aplican sin volver a publicar. El precio tachado del bloque de oferta del quiz se escribe en la moneda del mercado original y solo vale en las tiendas de esa moneda; las demás usan el precio tachado del producto principal de su tabla.

## Monedas: cobro en la moneda del visitante

Ateneo le muestra y le cobra a cada visitante en la moneda de su país, con un precio que calcula él mismo. No se usa Adaptive Pricing de Stripe: la sesión de pago se crea directamente en esa moneda.

- **País.** El navegador le pregunta a `https://api.country.is/` una vez por pestaña, apenas carga la tienda. Va desde el navegador porque ese servicio limita los pedidos por IP. Si no responde en 3 segundos (un bloqueador, sin conexión), ese visitante ve y paga en USD.
- **Cotización.** `convex/crons.ts` pide todos los días a las 00:00 UTC todas las cotizaciones a [Frankfurter](https://frankfurter.dev) y las guarda en `fxRates`. Para cargarlas a mano (la primera vez después de un deploy, por ejemplo): `npx convex run fx:refresh`. Si Frankfurter falla, quedan las del último día bueno; con más de 7 días se cobra en USD.
- **Monedas cobrables.** En la misma tarea se le pregunta a Stripe en qué monedas puede cobrar la cuenta (`country_specs`). Solo se usan esas; sin esa lista, o para un país cuya moneda no está, se cobra en USD. Las monedas de tres decimales (dinares) tampoco: redondear a la unidad se come demasiado del precio. Ni las muy débiles, donde un pedido de US$ 500 ya supera el máximo que Stripe cobra por operación (el som uzbeko, por ejemplo).
- **Precio.** El de la tienda en USD × la cotización del día, **redondeado para abajo y sin decimales**. Sin recargo. Cada producto se convierte por separado y el total es la suma de lo que se ve. Lo que tiene precio nunca queda en cero: cuesta al menos una unidad. Un pedido que supere el máximo de Stripe en esa moneda se cobra en USD. Los descuentos (downsell, post-compra) se aplican al precio en USD y después se convierte. La regla está en `shared/local-prices.js` y la usan igual las páginas y el servidor.
- **Qué ve el comprador.** El mismo número en el quiz, la landing custom, el checkout, `/oferta`, la post-compra, el recibo y su tarjeta. El visitante de EE.UU., o aquel cuyo país no se pudo saber, ve USD con centavos.
- **Quién decide.** El navegador solo dice la moneda; los importes los calcula el servidor al abrir la orden. Si la cotización cambia entre que se mostró y que se cobra, el checkout avisa que el precio cambió.
- **Qué guarda la orden.** `orders` y `transactions` quedan en la moneda en que se pagó. `orders.base` guarda el precio en USD y la cotización usada: las cotizaciones no se conservan, así que es lo único que permite reconstruirlo. Los avisos de Discord y Pushover dicen lo pagado y, entre paréntesis, ese precio en USD.
- **Lo que se recibe.** Stripe convierte cada cobro a USD al liquidar y descuenta su comisión de conversión. Como no hay recargo y el precio se redondea para abajo, lo que llega es algo menos que el precio en USD; en monedas fuertes (euro, libra, franco) el redondeo puede restar hasta ~4% de un precio de US$ 19.
- **Analíticas.** La facturación se separa por moneda. El ROAS en USD cuenta solo las ventas en USD; la vista en USD de todo queda pendiente.
- **Reembolsos.** Se hacen en Stripe, en la moneda en que se pagó.
- **Landing custom.** Los precios salen de `{{price}}`, `{{original_price}}`, `{{savings}}` y `{{currency}}`; cualquier otro importe se escribe `{{amount:17}}` para que se convierta igual. Un importe tipeado a mano queda como está. La página espera hasta 3 segundos a saber la moneda antes de mostrarse, con la pantalla de carga de la tienda mientras tanto; si no llega, se muestra en USD y no cambia después (cambiarla recargaría la página).
- **Quiz.** Se convierte la tarjeta de precio. Un importe que el vendedor haya escrito en el texto de un paso queda como está.
- **Landing clásica.** No convierte sus precios, así que por ahora no se puede crear ni editar desde el panel (`src/panel/features.js`). Una que ya esté publicada sigue en línea, en USD, hasta que se despublique.
- **Panel.** Precios y vistas previas siguen en USD.

### En Stripe

- Apagar Adaptive Pricing (Settings → Payments → Adaptive Pricing), en prueba y en live. El código ya crea cada sesión con la conversión de Stripe desactivada.
- El webhook compara el importe y la moneda del cobro con los de la orden; si no coinciden, la orden queda en «Revisar cobro».

### Prueba antes de producción

Las pruebas automáticas simulan Stripe, así que un pago real en otra moneda se prueba a mano en el entorno de desarrollo:

1. Desplegar y cargar las cotizaciones (`npx convex run fx:refresh`). El resultado dice cuántas monedas confirmó Stripe.
2. Verse como otro país: con VPN, o guardando el país a mano en el navegador (`sessionStorage.setItem('visitor_country', 'MX')` y recargar).
3. Recorrer quiz o landing custom → checkout → pago con tarjeta de prueba, en dos o tres monedas (una sin decimales, como JPY o CLP). El precio tiene que ser el mismo en todas las pantallas, la orden tiene que quedar **pagada** en esa moneda y el recibo llegar en ella.
4. Repetir con la oferta con descuento y la de post-compra.
5. Mirar en Stripe cuánto llegó en USD por cada pago, para conocer la comisión de conversión real.

## Matriz de las seis etapas

Se conservan 5 idiomas y se agregan 37. La primera etapa cubre el piloto de francés, japonés y catalán. Las etapas 2 a 5 agrupan los demás mercados. La etapa 6 de verificación abarca todas las filas. Quedan fuera las dos variantes de chino, árabe, hebreo y urdu.

La columna Stripe indica el código solicitado en el formulario por defecto según la [lista de Checkout](https://docs.stripe.com/api/checkout/sessions/create#create_checkout_session-locale). De los 37 nuevos, 26 usan el idioma de tienda y 11 usan inglés en los campos del proveedor. Una preferencia explícita por el navegador conserva el modo automático. La elección del idioma de pago no cambia las otras pantallas.

**Pruebas locales OK** cubre claves y variables, guardado y publicación en Convex simulado, página de venta y checkout de ejemplo en dos anchos, compra con extra, confirmación de pago simulada, entrega y un intento de postcompra con importe incorrecto. No acredita una transacción real ni una revisión por hablantes nativos. Para todas las filas faltan las pruebas externas indicadas al final.

| Etapa | Idioma | Variante | Moneda sugerida | Habilitación | Stripe | Revisión nativa | Pruebas locales |
|---|---|---|---|---|---|---|---|
| Base | Español | es | USD | Existente | es | Sin cambios | OK |
| Base | Inglés | en-US | USD | Existente | en | Sin cambios | OK |
| Base | Portugués | pt-BR | BRL | Existente | pt | Sin cambios | OK |
| Base | Lituano | lt-LT | EUR | Existente | lt | Sin cambios | OK |
| Base | Polaco | pl-PL | PLN | Existente | pl | Sin cambios | OK |
| 1 | Francés | fr-FR | EUR | Existente | fr | Pendiente | OK |
| 1 | Japonés | ja-JP | JPY | Pendiente | ja | Pendiente | OK |
| 1 | Catalán | ca-ES | EUR | Existente | en | Pendiente | OK |
| 2 | Italiano | it-IT | EUR | Existente | it | Pendiente | OK |
| 2 | Alemán | de-DE | EUR | Existente | de | Pendiente | OK |
| 2 | Neerlandés | nl-NL | EUR | Existente | nl | Pendiente | OK |
| 2 | Finés | fi-FI | EUR | Existente | fi | Pendiente | OK |
| 2 | Croata | hr-HR | EUR | Existente | hr | Pendiente | OK |
| 2 | Eslovaco | sk-SK | EUR | Existente | sk | Pendiente | OK |
| 2 | Griego | el-GR | EUR | Existente | el | Pendiente | OK |
| 2 | Búlgaro | bg-BG | EUR | Existente | bg | Pendiente | OK |
| 2 | Esloveno | sl-SI | EUR | Existente | sl | Pendiente | OK |
| 2 | Letón | lv-LV | EUR | Existente | lv | Pendiente | OK |
| 2 | Estonio | et-EE | EUR | Existente | et | Pendiente | OK |
| 3 | Sueco | sv-SE | SEK | Pendiente | sv | Pendiente | OK |
| 3 | Danés | da-DK | DKK | Pendiente | da | Pendiente | OK |
| 3 | Noruego (bokmål) | nb-NO | NOK | Pendiente | nb | Pendiente | OK |
| 3 | Turco | tr-TR | TRY | Pendiente | tr | Pendiente | OK |
| 3 | Rumano | ro-RO | RON | Pendiente | ro | Pendiente | OK |
| 3 | Húngaro | hu-HU | HUF | Pendiente | hu | Pendiente | OK |
| 3 | Checo | cs-CZ | CZK | Pendiente | cs | Pendiente | OK |
| 3 | Ruso | ru-RU | RUB | Pendiente | ru | Pendiente | OK |
| 4 | Serbio | sr-RS | RSD | Pendiente | en | Pendiente | OK |
| 4 | Ucraniano | uk-UA | UAH | Pendiente | en | Pendiente | OK |
| 4 | Macedonio | mk-MK | MKD | Pendiente | en | Pendiente | OK |
| 4 | Albanés | sq-AL | ALL | Pendiente | en | Pendiente | OK |
| 4 | Islandés | is-IS | ISK | Pendiente | en | Pendiente | OK |
| 4 | Armenio | hy-AM | AMD | Pendiente | en | Pendiente | OK |
| 4 | Georgiano | ka-GE | GEL | Pendiente | en | Pendiente | OK |
| 4 | Kazajo | kk-KZ | KZT | Pendiente | en | Pendiente | OK |
| 5 | Coreano | ko-KR | KRW | Pendiente | ko | Pendiente | OK |
| 5 | Hindi | hi-IN | INR | Pendiente | en | Pendiente | OK |
| 5 | Bengalí | bn-BD | BDT | Pendiente | en | Pendiente | OK |
| 5 | Indonesio | id-ID | IDR | Pendiente | id | Pendiente | OK |
| 5 | Malayo | ms-MY | MYR | Pendiente | ms | Pendiente | OK |
| 5 | Vietnamita | vi-VN | VND | Pendiente | vi | Pendiente | OK |
| 5 | Tailandés | th-TH | THB | Pendiente | th | Pendiente | OK |

## Monedas y pagos

Lo que sigue viene de cuando cada tienda elegía su moneda (18 monedas siempre disponibles y 24 que se habilitaban consultando la cuenta de Stripe). Esa elección ya no existe; la lista de `shared/currencies.js` se conserva para escribir los importes de las monedas más usadas como se escriben en su país, y el gasto publicitario. La columna «Moneda sugerida» de la matriz es histórica.

Los importes siguen las [reglas por moneda de Stripe](https://docs.stripe.com/currencies). JPY, KRW y VND se cobran en unidades enteras. ISK usa coronas enteras, multiplicadas por 100 solo al comunicarse con Stripe. HUF admite dos decimales para cobros. Se comprueban los máximos del carrito y de la postcompra por separado, además del límite de Ateneo de 99.999.999 unidades internas por precio. Los mínimos y restricciones propios del medio y la liquidación requieren una prueba con la cuenta. No hay conversión de divisas automática.

La orden conserva la moneda de la tienda. La oferta de postcompra es otra sesión de Stripe de la misma tienda: se muestra en la moneda de la tienda y Stripe vuelve a ofrecerle al comprador pagar en la suya.

## Verificación local y pendientes

Estas notas son de la implementación de los 42 idiomas, anterior a la v2 de ofertas y mercados. Clonar una tienda y cambiarle el idioma o la moneda ya no existen, así que las pruebas de esos casos que se mencionan abajo tampoco. La v2 todavía no está desplegada en producción.

- **Traducción.** 376 campos por idioma, 13.912 campos nuevos. Traducción automática local con correcciones manuales en botones, estados de pago y otros textos. Se validaron la estructura y las variables. Queda revisar con hablantes nativos la naturalidad, la terminología, los mensajes de error y el contexto comercial, especialmente en correos y soporte.
- **Regresión.** Antes pasaban 708 pruebas. La primera implementación pasó 868 pruebas de 70 archivos con `pnpm test`. Se incluyen las pruebas de idioma, clonación y cambio a JPY sin modificar el origen, permisos, productos, descuentos, pedidos, webhooks, soporte, correos y enlaces de entrega. Los servicios externos se simularon. Una comprobación adicional de TypeScript en modo estricto para Convex devolvió los mismos 73 diagnósticos que en la referencia inicial.
- **Correcciones posteriores.** En una copia aislada con los cambios de idiomas y monedas pasaron 876 pruebas. Las ocho nuevas cubren la confirmación de ISK, el recibo y la postcompra con monedas distintas, las sesiones pendientes, los precios tachados en el quiz y los mensajes de cobro en bengalí y armenio. Los textos de pago se revisaron en los 37 idiomas nuevos. No hubo revisión nativa.
- **Navegador.** 168 vistas en Chrome local con datos de prueba, 42 idiomas por dos pantallas y dos anchos de 360 y 1366 px. Sin desborde horizontal del documento ni variables simples visibles sin sustituir. Se comprobó el precio del checkout en cada caso. Falta comprobar dispositivos reales, fuentes de cada sistema, el formulario real de Stripe y los clientes de correo.
- **Compilación.** `pnpm build` pasó. El JavaScript de entrada pasó de 474,14 a 435,70 kB, de 148,85 a 135,75 kB con gzip. Es el peso de la entrada, no de toda la página. El inglés se incluye de base. Los demás diccionarios se cargan por separado según el navegador, tienda o pedido. El panel precarga todos para edición y vista previa.
- **Servicios externos.** No se desplegó en Convex ni en producción. Faltan la consulta a la cuenta, los cobros de prueba reales con Checkout y sus webhooks, la entrega de correo, la recuperación, el soporte y la generación con los proveedores configurados. No se modificaron tiendas reales.
