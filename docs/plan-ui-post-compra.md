# Post-compra · Plan de implementación y pruebas

**Estado** · Acceso al editor implementado en el panel. El rediseño de la tienda queda planificado, pendiente de implementación.

**Objetivo** · Que el comprador entienda qué suma el adicional y cuánto pagaría. Después de cerrar el modal, la ruleta sigue siendo lo primero que encuentra si tiene un giro disponible.

De la plantilla de Bilbao tomamos la conexión entre ambas compras, la vista previa del contenido y la oferta junto al botón. Conservamos la identidad de cada mercado, su paleta y sus controles de visibilidad. Ninguna oferta requiere completar campos nuevos ni volver a publicarse para aprovechar el diseño.

## Acceso al editor desde el panel

En `/panel/ofertas/:offerId/post-compra`, **Configurar detalles post compra** aparece junto a la explicación sobre los beneficios y el video. Abre `/panel/ofertas/:offerId/checkout#postPurchaseBenefits` en otra pestaña para conservar los cambios sin guardar en la primera. El editor selecciona **Post-compra**, despliega **Beneficios** y lleva el foco a su encabezado. La sección **Video VSL** queda a continuación.

- Usar el enlace de `OfferFormPage.jsx` con `offerCheckoutPath` y el identificador de la oferta actual. Mantener la selección habitual de mercado de la vista previa. Cada oferta comparte un editor entre sus mercados.
- Dejar el acceso disponible sin producto, sin mercado o con la post-compra desactivada. En esos casos se puede preparar el contenido aunque falte la vista previa. El editor refleja la activación guardada.
- Abrir el enlace no guarda, publica ni activa la oferta. La activación se guarda en la pestaña original. El contenido se guarda como borrador y se publica desde el editor.
- Verificar con `test/post-purchase-panel.test.js` que la oferta y la sección sean correctas y que abrir el editor no ejecute escrituras. Revisar también el enlace inverso existente, **Configurar producto y activación**.

## 1. Modal inicial

Orden de lectura propuesto para móvil, de arriba abajo.

| Zona | Contenido |
| --- | --- |
| Confirmación | Conservar «Compra confirmada» y «Oferta especial». Dejar visible el cierre. |
| Titular | «Complementá tu compra con **[nombre del adicional]**». Destacar el producto. Adaptar el tratamiento al idioma del mercado. |
| Motivo para sumarlo | Usar la descripción publicada del adicional, si existe. Debe poder leerse sin reproducir el video. |
| Vista previa | Un solo video o portada según lo disponible. Evitar repetir la misma portada inmediatamente debajo. |
| Beneficios | Hasta tres títulos, en el orden del editor. Dejar el detalle para la página. |
| Decisión | Etiqueta de etapa, precio vigente, botón de compra y opción de rechazar. Conservar el importe y la tarjeta enmascarada en el botón rápido, el cambio de medio y la aclaración de cobro separado. |

En celulares, mantener el precio y las acciones a mano mientras se desplaza el contenido. Cuando se abre el formulario, conservar el resumen compacto actual. No repetir la presentación ni desplazar los campos de pago hacia abajo.

### De dónde salen los beneficios

El editor ya tiene **Post-compra · Beneficios**. La lista `postPurchaseBenefits.items` empieza vacía y admite hasta seis elementos. Cada uno tiene título y puede tener descripción. La cifra de tres es un límite visual propuesto para el modal inicial.

| Contenido publicado | Modal inicial | Página |
| --- | --- | --- |
| Sección desactivada, vacía o sin traducción disponible | Omitir el bloque y su espacio | Omitir el bloque y su espacio |
| Uno a tres beneficios | Mostrar sus títulos | Mostrar todos con sus descripciones disponibles |
| Cuatro a seis beneficios | Mostrar los tres primeros títulos | Mostrar todos en el orden original |

Sin beneficios, dejar que la descripción y la portada o el video presenten el producto. Si también faltan, ir directamente del nombre a la oferta. Separar las condiciones de compra de los beneficios. Evitar inventar resultados, regalos, garantías o valores individuales.

## 2. Una etiqueta por etapa

| Momento | Texto propuesto | Ubicación y condición |
| --- | --- | --- |
| Oferta inicial | **PRECIO ESPECIAL DISPONIBLE AHORA** | Sobre el importe inicial cuando hay una referencia de precio mayor visible. Sin esa referencia, mantener «Oferta especial» y el precio actual. |
| Giro disponible o en curso | Invitación actual de la ruleta | Conservar la rueda como protagonista. Esperar al resultado antes de mostrar el premio. |
| Descuento de ruleta vigente | **DESCUENTO DESBLOQUEADO** | Reemplazar la etiqueta del premio en el modal y la página. Mostrar el mismo descuento al volver. Respetar la opción de mostrar descuentos. |
| Última oferta real | **ÚLTIMA OPORTUNIDAD** | Reservar para la etapa `final` ya desbloqueada. Evitar repetirlo en el titular. No agregar una cuenta regresiva ni dar a entender que queda una sola unidad. |

El indicador junto al texto puede usar un punto o ícono en el color de acento de la oferta. El mensaje debe entenderse también sin color. El último descuento puede habilitarse a las 48 horas, pero la interfaz solo lee la etapa que recibe. El tiempo transcurrido, el origen por email o la ausencia de ruleta no determinan por sí solos que sea la oferta final.

## 3. La página después de cerrar el modal

**Idea central** · Que el comprador vea cómo cambia el precio del mismo producto cuando gana. La portada, el nombre y la ubicación del precio dan continuidad a la experiencia.

1. **Antes de girar.** Conservar la ruleta arriba y la miniatura que lleva al contenido. Debajo, presentar el producto con su descripción y una sola portada grande o un reproductor. Si la oferta no tiene ruleta, empezar directamente por el producto y la acción de compra.
2. **Al ganar.** Mantener la rueda detenida en el premio. Agrupar etiqueta, porcentaje visible, precio anterior tachado, precio vigente y botón en un mismo bloque. Destacar brevemente el nuevo importe al terminar el giro, respetando la preferencia de movimiento reducido. Al volver, mostrar el resultado estable.
3. **Para quien necesita más detalle.** Presentar los beneficios existentes como una lista visual de tarjetas compactas. Conservar el título y subtítulo de la sección. Probar dos aclaraciones breves junto al precio cuando correspondan, «Pago único» y «Tu compra original no cambia». Evitar duplicarlas si ya están visibles.
4. **Al decidir.** Mantener la barra móvil actual cuando hay descuento y el botón principal sale de pantalla. Conservar el acceso a la compra original. Sin adicional disponible, mostrar únicamente la entrega como hoy.

## 4. Orden de implementación

Hacer cada paso por separado. Antes de continuar, comprobar el resultado en la vista previa y en la tienda. Conservar la paleta de cada mercado mediante los colores de compra actuales. No agregar estilos globales que puedan cambiar el checkout principal o `/oferta`.

| Paso | Trabajo | Condición para avanzar |
| --- | --- | --- |
| 1. Registrar el estado actual | Usar las vistas de `PostPurchasePreview.jsx` y los casos de prueba de la tienda. Capturar modal inicial, página con giro disponible, premio, oferta final y resumen de pago a 375 px y en escritorio. | Identificar en cada captura el precio, el botón, la salida y el acceso al pedido. Registrar cualquier fallo previo por separado. |
| 2. Textos y modal | Trabajar en `shared/locales/`, `PostPurchaseOfferCard.jsx` y `post-purchase.css`. Aplicar el límite de tres títulos solo a la presentación inicial. Mantener el contenido completo en el editor y en la página. | Los mercados conservan sus textos y colores. Sin portada ni beneficios no quedan huecos. El formulario conserva el resumen compacto. |
| 3. Página y ruleta | Ajustar `PostPurchasePitch` en `PostPurchasePage.jsx` y el bloque de premio de `PostPurchaseWheel.jsx`. Reutilizar `WheelPrize` en página y modal. Mantener la rueda montada al ganar. | Cerrar el primer modal lleva a la ruleta disponible. El precio del premio coincide en página, modal, barra móvil y formulario. El recibo sigue accesible. |
| 4. Revisión conjunta | Comparar el editor con la tienda, repetir la matriz de abajo, ejecutar la suite completa y la compilación. Actualizar el README al implementar el rediseño. | Resolver diferencias antes de publicar. Si una corrección requiere cambiar el flujo de cobro, dejarla fuera de este cambio visual y documentarla aparte. |

Los archivos de la tienda están en `src/storefront/`. Quedan fuera los cambios a Stripe, Convex, precios, plazos, emails, eventos, elegibilidad del pago rápido, giro de la ruleta y arquitectura. Tampoco se agregan campos al panel, generación automática de contenido, consultas ni dependencias.

## 5. Puntos críticos revisados en el código

| Riesgo | Qué preservar y cómo comprobarlo |
| --- | --- |
| Mostrar el premio antes de tiempo | `PostPurchasePage` distingue la etapa visible durante el giro de la etapa ya devuelta por el servidor. Conservar esa distinción y el bloqueo actual. Si falla el giro, mostrar el error y permitir reintentar sin anunciar un premio. |
| Perder el descuento o volver al precio anterior | Usar los valores de `postPurchaseAmounts` y la etapa vigente. Nunca recalcular precios, ahorro o porcentajes en JSX. Si el redondeo local elimina la referencia anterior, omitir el tachado y la etiqueta de precio especial inicial. Probar una actualización de precio con el formulario abierto. |
| Confundir oferta final con premio | El premio usa el porcentaje de la ruleta. La etapa final tiene su propio importe y porcentaje y puede existir sin ruleta. Probar el regreso por email antes y después de la etapa final. Mantener el temporizador actual independiente de la selección de etapa. |
| Interferir con un cobro | Mantener los manejadores, las referencias de los botones y los estados de espera de `PostPurchaseModal` y `useQuickPostPurchase`. No duplicar controles interactivos dentro de las tarjetas. En 3DS o con respuesta pendiente, comprobar que el cambio visual no reinicia el pago ni habilita la ruleta. Ante rechazo confirmado se abre el formulario al precio vigente. |
| Mostrar una tarjeta donde no corresponde | Mantener la etiqueta que entrega `quick` y su enmascaramiento. Comprobar visita original, otro medio, compra sin guardar, recarga, vencimiento y retorno por email. El enlace de recuperación abre el formulario habitual cuando corresponde. |
| Romper la vista previa o publicar por accidente | La vista previa comparte `PostPurchaseOfferCard`, `PostPurchasePitch` y la ruleta con la tienda. Preservar los anclajes de edición, incluso con tres títulos visibles de seis. Verificar borrador modificado frente a versión publicada en otro mercado. La simulación no puede contactar a Stripe. |
| Mostrar contenido incompleto o desactualizado | Usar `postPurchaseContent` con el contenido ya localizado. Mantener los marcadores de producto e importe. Revisar los consumidores de cada texto antes de cambiarlo para no modificar otros flujos. Con traducción pendiente, respetar las omisiones actuales. |
| Duplicar el video o perder el foco | Conservar la posición compartida del video y la miniatura que lleva al reproductor. Comprobar portada rota, video vertical y horizontal, cierre por teclado, foco al ganar y movimiento reducido. Mantener las referencias que usa la barra móvil para saber cuándo el botón sale de pantalla. |

## 6. Pruebas y salida

- **Contenido.** Probar cero, uno, tres y seis beneficios, sección desactivada y traducción incompleta. Con seis, el modal inicial muestra tres títulos y la página los seis completos. El borrador conserva los seis. Verificar nombre largo, contenido mínimo y botones de visibilidad apagados.
- **Recorrido.** Verificar en móvil de 320 y 375 px y en escritorio. Probar aceptar, cerrar con la X, rechazar, regresar a la pestaña, girar en la página y en el modal de salida, recargar después de ganar y volver por correo. Probar también sin ruleta, sin oferta y con el adicional ya comprado. La barra nunca debe tapar la entrega ni las acciones del formulario.
- **Pruebas automatizadas.** Ampliar `test/checkout-editor-render.test.js` para el detalle visual y `test/post-purchase-wheel.test.js` y `test/post-purchase-return.test.js` para las transiciones. Mantener verdes las pruebas de un clic, edición, colores, idiomas, checkout y oferta de salida. Ejecutar `pnpm test`, `pnpm build` y `git diff --check`.
- **Criterio de salida.** Frenar la publicación ante un precio inconsistente, exposición de tarjeta fuera de la visita, pérdida de la ruleta o del acceso original, escrituras desde la vista previa o una acción de pago inaccesible. Comprobar el pago rápido en el entorno de prueba porque el editor solo simula el pago.
- **Reversión.** Mantener el cambio visual separado del acceso del panel para poder restaurar los componentes, estilos y textos anteriores sin perder el botón del editor. El interruptor de pago rápido controla cobros y no revierte la interfaz.
- **Conversión.** Comparar por mercado la proporción de compras principales elegibles con adicional pagado y el ingreso adicional por compra principal elegible si los datos actuales permiten calcularlos. Usar el mismo plazo de observación para incluir recuperaciones por email. Registrar cambios de precio o campaña al interpretar los resultados.
