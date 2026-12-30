# Persuasión comercial en la postcompra de Ateneo

Queremos que más compradores sumen el adicional. La propuesta es presentar la oferta como una ventaja que desbloquearon con su compra, mostrar el ahorro en su moneda y hacer que el premio sea fácil de aprovechar en ese momento.

Esta pasada continúa el [rediseño de postcompra](./plan-ui-post-compra.md). Sustituye sus textos comerciales donde se indica abajo. Conserva la identidad visual de Ateneo, los controles, las etapas y el recorrido de pago. Se aplica a las ofertas existentes al actualizar la tienda, sin editar ni volver a publicar cada oferta.

**Implementación local.** Las ocho mejoras quedaron implementadas y probadas en desarrollo. Ver el [registro de pruebas y sus límites](./qa-recuperacion-post-compra.md#verificación-de-la-pasada-comercial). La comparación de ventas queda pendiente hasta contar con datos posteriores a la publicación.

## Qué vería el comprador

Ejemplo en USD con un adicional de $19, una referencia inicial de $47 y un descuento del 30 % en la ruleta. Los importes son ilustrativos. La tienda sigue usando los precios reales del mercado.

| Oferta inicial | Después de girar | Última oferta |
| --- | --- | --- |
| **Compra confirmada → Oferta desbloqueada** | **Descuento desbloqueado** | **Última oportunidad** |
| ¡Espera! También puedes llevarte **{producto}** | **30% OFF** · ¡Felicidades! Tu premio ya está aplicado | **Tu mejor precio para este producto** |
| Descripción y hasta tres beneficios | Nombre del producto | Nombre y descripción del producto |
| Precio especial por tu compra | | 40% OFF |
| ~~$47.00~~ **$19.00 USD** | ~~$19.00~~ **$13.30 USD** | ~~$19.00~~ **$11.40 USD** |
| Ahorras $28.00 | Ahorras $5.70 | Ahorras $7.60 |
| **Sí, quiero sumarlo a mi pedido** | **Sí, quiero aprovechar mi descuento** | **Sí, quiero el mejor precio** |

La tabla muestra las acciones que abren el formulario. El modal de un clic usa **«Sí, comprar ahora»** o **«Comprar ahora con descuento»**. El total permanece visible arriba y el botón lo referencia para lectores de pantalla. El botón de la página y el de la barra móvil conservan el importe y la tarjeta enmascarada. «Usar otro medio de pago», «No, gracias», el cierre y las aclaraciones actuales mantienen su función y visibilidad.

## 1. Convertir la ruleta en una recompensa

**Invitación.** Reutilizar los espacios actuales de la ruleta de la página y del modal de salida. Sustituir la explicación de por qué el comprador pudo haber rechazado el precio. El mensaje también debe funcionar para quien entra directamente por email.

| Espacio actual | Texto propuesto en español |
| --- | --- |
| Apertura y titular | ¡Espera! Tienes un regalo por tu compra |
| Descripción | Gira la ruleta y descubre cuánto puedes ahorrar en **{producto}**. |
| Etiqueta | Tienes 1 giro disponible |
| Refuerzo | Todos los giros tienen premio |
| Botón | Descubrir mi descuento |

El regalo es el descuento. Evitar sugerir que el producto es gratis o que el resultado es aleatorio. La rueda ya muestra el descuento configurado. Mantener «Girando…», la espera del servidor, el error y el reintento. Un fallo no anuncia un premio ni consume visualmente la oportunidad.

**Resultado.** Usar una sola etiqueta «Descuento desbloqueado», el porcentaje vigente y una frase debajo. En el giro recién completado, usar «¡Felicidades! Tu premio ya está aplicado». En un premio guardado, usar «Tu descuento sigue disponible. ¡Aprovéchalo!». Así se mantiene el impulso sin invitar a posponer la compra.

| Situación | Tratamiento |
| --- | --- |
| Gira en la página, incluso desde un email | Celebrar al terminar el giro con el estado visual `justWon` existente. |
| Gira en el modal de salida | Celebrar en la tarjeta de premio con `won`. Al cerrar, mantener la rueda detenida, el importe y el foco en la página. |
| Recarga o vuelve con premio por email | Mostrar el premio estable. La frase de continuidad también funciona al cerrar el modal. Sin nueva animación ni otro giro. |
| Vuelve con pago retomable | Priorizar el resumen, la carga, el error con reintento o el formulario. Mantener el precio vigente y la recuperación sin tarjeta guardada. |
| Ya está en la etapa final o ya compró | Mostrar la oferta final o la entrega según corresponda. Omitir la invitación a girar. |

En [PostPurchaseWheel.jsx](../src/storefront/PostPurchaseWheel.jsx) y [PostPurchaseOfferCard.jsx](../src/storefront/PostPurchaseOfferCard.jsx), reutilizar `WheelPrize` para las dos frases. La rueda que se ve al cerrar el modal no identifica por sí sola una visita nueva. Por eso la frase de continuidad evita afirmar que el comprador volvió. No guardar marcas de visita ni deducir el premio del origen del enlace.

## 2. Hacer tangible el ahorro

Mostrar **«Ahorras {importe}»** una sola vez cerca del total en cada superficie de venta. El total que se paga conserva la mayor jerarquía. En la ruleta, el porcentaje atrae la atención y la cifra explica cuánto representa. La barra fija conserva solo el precio y la acción.

- Usar la comparación que ya muestra [postPurchaseAmounts](../src/storefront/post-purchase-funnel.js). Para presentar el ahorro, tomar `reference` y `price` de [postPurchaseStage](../shared/post-purchase.js) y usar [money.minus(reference, price)](../src/storefront/visitor-money.js). Resolverlo en un único lugar de presentación compartido por modal y página.
- En la oferta inicial, la referencia es `compareAtPrice`. En la ruleta y la etapa final es el precio inicial del **adicional**. Nunca sumar descuentos ni comparar con el pedido principal. En el ejemplo, la ruleta ahorra $5.70, no $33.70.
- Exigir `showDiscount`, una referencia tachada visible después del redondeo y un formateador compatible. Si falta cualquiera, omitir la nueva línea. No restar cadenas, convertir monedas a mano ni calcular el ahorro a partir del porcentaje.
- En teléfonos bajos, integrar el ahorro en el espacio de la etiqueta o moverlo al contenido desplazable. Si compite con el total, «Usar otro medio de pago» o «No, gracias», tienen prioridad los controles. Mantener el resumen del formulario libre de argumentos comerciales.

## 3. Reforzar el deseo en la oferta y el cierre

**Oferta inicial.** Mantener los dos pasos. Cambiar el segundo a «Oferta desbloqueada». Usar «¡Espera! También puedes llevarte **{producto}**» para destacar el producto una sola vez y evitar repetir «desbloqueada». Conservar la descripción publicada. Elegir una versión breve que funcione para todos los tamaños en cada idioma.

**Precio y acción.** Donde ya aparece la etiqueta inicial, sustituirla por «Precio especial por tu compra». Mantener [PostPurchaseLabel.jsx](../src/storefront/PostPurchaseLabel.jsx) como único responsable de las etiquetas por etapa. Usar «Sí, quiero sumarlo a mi pedido» para abrir el formulario inicial, también en la página sin ruleta. En el premio, usar «Sí, quiero aprovechar mi descuento» y en la etapa final «Sí, quiero el mejor precio». Mantener coherencia entre modal, página y barra móvil. Si falta espacio, acortar la acción conservando su sentido.

**Beneficios.** En el cuerpo desplazable del modal, introducir los tres primeros títulos con «Todo lo que también puedes llevarte». En [PostPurchasePage.jsx](../src/storefront/PostPurchasePage.jsx), usar «Todo esto puede ser tuyo hoy» para el encabezado predeterminado de hasta seis tarjetas. Conservar el título y subtítulo personalizados, el orden y las descripciones disponibles. Usar [isDefaultText](../shared/locales/index.js) para reconocer el título predeterminado vigente al presentar la página. Conservar el valor base guardado por el editor para seguir reconociendo ofertas antiguas.

Sin beneficios publicados, con la sección apagada o con una traducción incompleta, omitir también el encabezado. Conservar el premio inmediato y el formulario sin listas. La descripción y los beneficios existentes aportan el resultado concreto. Evitar inventar entregables, testimonios, garantías, unidades disponibles o promesas por producto.

**Compra en un clic.** Cuando la opción rápida esté disponible y lista, usar «Acceso inmediato · Compra en un clic» en el espacio de los sellos actuales con `showTrust` activo. En el modal, omitir el importe, la marca y los últimos cuatro dígitos dentro del botón. Conservar los estados de procesamiento y verificación. Con formulario común, recuperación por email, tarjeta vencida o pago en revisión, mantener los textos propios de cada estado. Evitar prometer que el banco nunca pedirá verificación.

**Última oferta.** Reservar «Última oportunidad» para la etapa visible `final` con etiqueta habilitada. Proponer «Tu mejor precio para este producto» y «Es la mayor rebaja de esta oferta. Súmalo a tu pedido y accede al instante». La página usa el espacio de texto final que ya existe. El modal usa el titular y la bajada. La etapa puede aparecer sin giro previo y el precio local puede coincidir por redondeo. Evitar «Acabamos de mejorar tu descuento» y cualquier promesa de vencimiento al cerrar o al terminar el contador.

## 4. Implementar sin alterar el recorrido

1. **Ruleta y premio.** Actualizar sus textos y las pruebas de giro en página, modal y recuperación. Comprobar que la misma etapa muestra el mismo precio en los tres recorridos.
2. **Ahorro y oferta inicial.** Incorporar la línea compartida, los nuevos encabezados, beneficios y acciones. Ajustar solo [post-purchase.css](../src/storefront/post-purchase.css) si hace falta espacio. Usar la paleta y los tamaños táctiles actuales.
3. **Un clic y etapa final.** Ajustar los sellos y textos según los estados que la interfaz ya recibe. Comprobar el botón normal, el cobro rápido y la barra móvil. Conservar el acceso a la entrega original.
4. **Idiomas en cada paso.** Aplicar los textos a los 42 archivos de [shared/locales](../shared/locales/). Mantener una sola aparición de cada marcador requerido, incluidos `{producto}` y `{importe}`. Aplicar las mayúsculas con CSS. Usar claves de presentación propias cuando haya otros consumidores. En particular, `wheel.spin` y `wheel.off` se usan en emails, `post.discount` también se usa en `/oferta` y `checkout.pay` identifica un pago. Conservar esas claves intactas.

El alcance admite textos, JSX de presentación, estilos locales, pruebas y documentación. Se mantienen la arquitectura, los precios, el giro, los temporizadores, los estados de pago, Stripe, Convex, rutas, emails enviados, atribución, analítica, checkout principal y `/oferta`. Sin campos, consultas, almacenamiento, eventos, variables ni controles nuevos. Si una frase necesita un dato que hoy no existe, simplificar la frase.

## 5. Criterios para darlo por terminado

- [x] **Importes.** En `test/post-purchase-wheel.test.js` cubrir el ejemplo completo, sin referencia, redondeo a igualdad, `showDiscount` apagado, COP, USD y retorno a USD por límite local. La diferencia coincide con los precios visibles y el total sigue siendo el mismo en botón, barra y formulario.
- [x] **Recorrido.** En `test/post-purchase-return.test.js` cubrir el giro normal y de salida, fallo y reintento, premio guardado, email con primer giro, etapa final sin giro y pago retomable. Mantener el foco y el movimiento reducido. Seguir el [QA de recuperación](./qa-recuperacion-post-compra.md) para enlaces incompletos, recarga y otro dispositivo.
- [x] **Contenido y traducción.** Probar cero, uno, tres y seis beneficios, título predeterminado antiguo en inglés y local, título personalizado, sección oculta y traducción incompleta. Verificar las claves directamente en los 42 idiomas, sin depender del respaldo en inglés. Revisar `test/checkout-editor-render.test.js`, `test/storefront-language.test.js` y `test/storefront-literals.test.js`.
- [x] **Móvil y escritorio.** Repetir las diez configuraciones por idioma del QA anterior con el nuevo texto. Incluir 320×510, 320×560 y 320×561, con y sin un clic. Verificar que el cuerpo desplazable conserve al menos 160 px desde 510 px de alto y que entren las tres acciones. Revisar también 320×509, horizontal, escritorio, nombre largo, video y navegación con teclado. Comparar el editor y la tienda.
- [x] **Regresión.** Verificar checkout principal, `/oferta`, emails, pago rápido, rechazo con formulario y recuperación sin compra automática. Ejecutar `pnpm test`, `pnpm build` y `git diff --check`. Documentar qué se simuló y qué se probó en dispositivos reales. Actualizar el recorrido del README al implementar.

## Cómo evaluar si ayuda a vender

Comparar por mercado el porcentaje de compras principales elegibles que suman el adicional y el ingreso adicional por compra elegible. Usar los datos existentes, con ventanas de igual duración y el mismo tiempo para que maduren las recuperaciones. Mantener estables precios, campañas y disponibilidad de un clic. Revisar también reembolsos cuando haya datos. Si no se puede identificar la población elegible, informar el denominador disponible y su limitación.

La hipótesis es que hacer visible el ahorro y presentar el descuento como una recompensa aumenta el interés por sumar el producto. Una comparación antes y después orienta la próxima decisión, sin aislar el efecto de cada frase.
