# Idiomas y monedas de Ateneo

## Cómo vender en otro idioma

Una oferta se arma una sola vez, en el idioma de su primer mercado: ese es su idioma original. Para venderla en otro idioma no se clona nada ni se cambia la tienda que ya existe: se abre otro mercado desde la oferta. Un mercado es una tienda de esa oferta en un idioma, con su dirección y sus precios. Una oferta tiene un mercado por idioma, y el idioma de una tienda no se cambia después.

La moneda no se elige: todas las tiendas cargan sus precios en USD (la moneda de `src/config/businessData.json`) y quien compra desde otro país paga en la suya en el checkout. Ver «Monedas: Adaptive Pricing».

1. **Abrí el mercado.** En el inicio de la oferta, «Abrir un mercado»: elegí el idioma y, si querés, el subdominio. Los idiomas en que la oferta ya vende no se pueden volver a elegir. La tienda nace activa, pero no vende hasta que no le falte nada: empieza sola cuando tiene precio, archivos, dirección y algo publicado.
2. **Completá la ventana que se abre.** Apenas se crea el mercado aparece una ventana. Si el idioma es nuevo para la oferta, avisa que se está traduciendo (puede tardar uno o dos minutos; no la cierres) y, mientras tanto, pide el precio del producto principal (en USD) y su nombre y su descripción en ese idioma. Los textos que no toques los completa la traducción; los que escribas quedan como los dejaste. Si el idioma ya estaba en la oferta, solo pide el precio.
3. **Cargá los demás precios** de esa tienda (bonos, extras y post-compra).
4. **Cargá el archivo de cada ebook en ese idioma**, en Productos.
5. **Revisá la traducción** en Idiomas y en la vista previa de la tienda.
6. **Definí la dirección** desde su Configuración. El inicio de la oferta lista lo que le falta a cada mercado; cuando no le falta nada, vende. Si querés revisarla con calma antes, pasala a borrador mientras tanto y activala al terminar.
7. **Probá.** Hacé un pago de prueba por medio previsto, incluidos los casos de descuento y postcompra. Verificá que el importe coincida con la orden, que lleguen los correos en el idioma de la tienda con el archivo de ese idioma, y que se pueda volver a la compra y responder desde soporte.

## Qué se traduce solo

Al abrir un mercado en un idioma que la oferta todavía no tiene, se traducen con Claude:

- los textos que escribiste en la landing clásica, el quiz, el checkout, los pop-ups, `/oferta`, `/gracias`, la post-compra y el downsell;
- el nombre y la descripción de cada producto.

No hace falta traducir los textos por defecto que nadie reescribió (botones, etiquetas, avisos de compra, emails, soporte): ya existen en los 42 idiomas y siguen solos el idioma de cada tienda. Los campos de Stripe también siguen el idioma de la tienda, o inglés si Stripe no lo admite.

Si la oferta ya vende en ese idioma, abrir otro mercado no traduce nada: usa los mismos textos y los mismos archivos, y solo quedan por cargar los precios.

No se traducen:

- **La landing custom.** Es HTML subido por el agente o pegado: hay una por idioma y se carga desde una tienda de ese idioma. Mientras un idioma no tenga la suya, sus tiendas muestran la landing clásica.
- **Los archivos y las apps.** Cada ebook necesita su archivo en cada idioma; una app usa el mismo link en todos.
- **Las imágenes y los videos.** Se muestran los originales, salvo que cargues una versión para ese idioma en Idiomas.
- **Marcas y nombres propios**, y los marcadores entre llaves como `{nombre}`. Si la traducción automática cambia un marcador, ese texto queda como en el original.

Cuando editás el original, al publicar desde el editor de landing, quiz o checkout se traduce primero lo nuevo en cada idioma y después se publica. Solo se traduce lo que cambió. Lo mismo pasa con el nombre y la descripción de un producto: si cambiás el original, su traducción se rehace, y el texto que vos escribiste para un idioma en el formulario del producto no se toca. Si la traducción de un idioma falla, la publicación sigue y ese idioma muestra esos textos en el idioma original hasta que los traduzcas desde Idiomas.

La traducción necesita `ANTHROPIC_API_KEY` en Convex. Sin ella el mercado se abre igual y sus textos quedan pendientes.

## La pantalla Idiomas

Está en el menú de la oferta (`/panel/ofertas/:offerId/idiomas`). Tiene una pestaña por cada idioma en que la oferta vende además del original. El menú muestra cuántos textos faltan traducir, y el inicio de la oferta lo indica en cada mercado, con «Traducir ahora» y «Revisar».

- **Pendientes.** Cuántos textos faltan en ese idioma y el botón «Traducir lo pendiente». Lo que falta se ve en el idioma original en las tiendas de ese idioma.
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

Cada mercado tiene sus propios precios, así que el mismo producto puede costar distinto en cada idioma. Los descuentos de downsell son porcentajes de la oferta y valen para todos sus mercados. Los cambios de precio se aplican sin volver a publicar. El precio tachado del bloque de oferta del quiz se escribe en la moneda del mercado original y solo vale en las tiendas de esa moneda; las demás usan el precio tachado del producto principal de su tabla.

## Monedas: Adaptive Pricing

Ateneo no detecta el país del comprador ni convierte importes: lo hace Stripe con [Adaptive Pricing](https://docs.stripe.com/payments/currencies/localize-prices/adaptive-pricing).

- **Qué ve el comprador.** La landing y el quiz muestran el precio en USD: ahí todavía no hay sesión de Stripe que diga su moneda. En el checkout, arriba del formulario de pago, Stripe muestra un selector con su moneda local y USD. Desde que el formulario carga, toda la página pasa a esa moneda: resumen del pedido, extras, precios tachados, ahorro y pop-up de salida. Lo mismo `/oferta` y la oferta de post-compra, que recuerdan la moneda dentro de la misma pestaña (y en `/gracias`, la de la orden pagada). Si el comprador elige USD en el selector, o Stripe no convierte para él (está en EE.UU., o su moneda no está disponible), todo queda en USD.
- **Exacto y convertido.** El total de la página y el botón de pagar son el importe que cobra Stripe en esa sesión. Los demás importes se convierten con el tipo de cambio de esa misma sesión (total local ÷ total en USD), así que con varios productos la suma de las líneas puede diferir en un centavo del total. Al entrar al checkout se ve USD durante el instante en que Stripe todavía no respondió (`src/storefront/buyerCurrency.js`).
- **Qué recibe el vendedor.** Siempre el importe en USD de la orden. Stripe garantiza el tipo de cambio 24 horas y le cobra la conversión al comprador (2–4%, incluida en el importe que ve); pagando en USD no la paga.
- **Qué guarda la orden.** `orders` y `transactions` quedan en USD: analíticas, ROAS y pixel de Meta no cambian. Lo que pagó el comprador en su moneda se guarda en `transactions.presentment` (`amount` en la unidad mínima de Stripe, `currency`). «Cobros y entregas» lo muestra debajo del total («El comprador pagó MXN 350.00») y tanto /gracias como el email de recibo lo usan como total, con el código de la divisa (`$350.00 MXN`) y sin precios por producto, para que coincida con su tarjeta. Si pagó en USD, el total también lleva su código (`$19.00 USD`). Los avisos de Discord y Pushover muestran los dos: `USD 19.00 (pagó MXN 350.00)`.
- **Cómo se prende.** En Stripe: Settings → Payments → Adaptive Pricing. Sandbox y live tienen cada uno su interruptor. Con el interruptor apagado el checkout funciona igual que antes, en USD. Requiere que USD sea moneda de liquidación de la cuenta.
- **Medios de pago.** En moneda local Stripe puede ofrecer medios propios del país (Pix, iDEAL, SEPA, Klarna…) si están activos en Settings → Payment methods. Los de confirmación demorada ya están contemplados: la orden se paga cuando llega `async_payment_succeeded`.
- **Reembolsos.** Se hacen en Stripe sobre el importe en USD; Stripe le devuelve al comprador en la moneda en que pagó, al mismo tipo de cambio.

### El webhook y la versión de API

El importe que se valida contra la orden es el de la moneda de la tienda. Stripe lo manda en `amount_total` / `currency` y lo del comprador en `presentment_details`. Un endpoint de webhook con una versión de API anterior a `2025-03-31` lo recibe al revés (la moneda local en `currency`, lo de la tienda en `currency_conversion`); `sessionAmounts` (`convex/lib/stripe.ts`) lee las dos formas. Si el importe en la moneda de la tienda no coincide, la orden queda en «revisar» como cualquier cobro distinto a la orden, y el log incluye la versión de API del evento.

### Prueba antes de producción

No hay forma de probar la conversión con las pruebas automáticas: Stripe está simulado. Antes de activar en live, en el sandbox:

1. Mirá la versión de API del endpoint (Developers → Webhooks) y prendé Adaptive Pricing.
2. Abrí el checkout de una tienda con las claves de prueba. En sandbox, Stripe.js muestra solo su asistente de pruebas abajo a la derecha de cualquier página con el formulario de pago: ahí se elige el país del comprador (por ejemplo, México). Tiene que aparecer el selector MXN / USD, la orden tiene que quedar **pagada** en USD con «El comprador pagó MXN…», y el recibo tiene que llegar con el total en MXN.
3. Repetí eligiendo USD en el selector, y aceptando la oferta de post-compra.
4. Si alguna orden cae en «revisar», no actives en live: el log del webhook dice con qué versión de API llegó.

Stripe no documenta con qué decide la moneda («varias características de la sesión»), así que una VPN suele servir para verlo en live pero no está garantizado. El truco del email `algo+location_MX@example.com` solo vale si la sesión se **crea** con ese email, y el checkout de Ateneo lo pide después de crearla: sirve para la oferta de post-compra (que hereda el email de la compra), no para el primer pago.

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

Lo que sigue viene de cuando cada tienda elegía su moneda (18 monedas siempre disponibles y 24 que se habilitaban consultando la cuenta de Stripe). Esa elección y la consulta ya no existen; la lista de `shared/currencies.js` se conserva para escribir lo que pagó cada comprador en su moneda y el gasto publicitario. La columna «Moneda sugerida» de la matriz es histórica.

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
