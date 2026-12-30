# Plan de rediseño de la postcompra de Ateneo

**Objetivo.** Aumentar las compras del adicional. El modal debe explicar de un vistazo qué aporta el producto y cuánto cuesta. Al cerrar, la ruleta ocupa el primer plano si hay un giro disponible. Al ganar, el comprador ve cuánto baja el precio junto al botón de compra.

**Punto de partida.** Ya existen los dos pasos del modal, el producto destacado, el video o la portada, los beneficios y la zona de decisión fija en móvil. La página ya tiene miniatura, ruleta, premio compartido y barra móvil. En el panel ya funciona **Configurar detalles post compra**. Las fases 0 a 3 están implementadas localmente. Ver el [registro de verificación](./qa-recuperacion-post-compra.md) para la cobertura y las pruebas externas pendientes.

**Alcance.** Tras la corrección aislada de la fase 0, limitar los cambios a presentación en JSX, CSS de postcompra, textos localizados y pruebas. Conservar la identidad de cada mercado y sus opciones de visibilidad. Las ofertas publicadas deben aprovechar el cambio sin configuración ni publicación adicional. Mantener intactos el checkout principal, `/oferta`, Stripe, Convex, precios, temporizadores, eventos y reglas de la ruleta. Usar los datos y componentes existentes.

## Fase 0 · Aislar el pedido al volver por email

En un navegador compartido, `/post-purchase?from=email` sin sesión pudo mostrar el nombre y el correo del comprador anterior y abrir su formulario pendiente. La simulación no confirmó ningún cobro. La fase 0 ya incluye la corrección y sus pruebas de regresión.

1. En `test/checkout-interaction.test.js`, montar `ThankYou` con otra compra guardada. Reproducir el fallo antes de corregirlo. Agrupar en tres pruebas el enlace sin sesión o con sesión vacía, la recarga con sesión propia en el historial y la visita directa sin marca de email.
2. En `src/storefront/CheckoutPages.jsx`, conservar la prioridad de `session_id` y `location.state?.purchaseSession`. Consultar `lastPurchase(subdomain)` únicamente cuando `openedFromEmail(params)` sea falso. Mantener la normalización de enlaces actual.
3. Verificar el [QA de enlaces y recuperación](./qa-recuperacion-post-compra.md). El test de normalización por sí solo no ejercita la selección del pedido en `ThankYou`.

**Para avanzar**, un enlace de email sin referencia propia debe mostrar «Compra no encontrada» sin consultar el pedido recordado ni iniciar su pago. Los enlaces válidos nuevos y anteriores, la recarga y la visita directa conservan su comportamiento. Mantener esta corrección independiente del rediseño.

## Fase 1 · Textos de venta en los 42 idiomas

Abrir con **«Complementa tu compra con {producto}»**. Destacar el nombre y adaptar el tratamiento a cada mercado. Usar la descripción publicada para explicar por qué vale la pena sumarlo, incluso sin reproducir el video.

| Momento | Mensaje y condición |
| --- | --- |
| Oferta inicial | **PRECIO ESPECIAL DISPONIBLE AHORA** junto al total si `postPurchaseAmounts` devuelve un `previous` mayor y visible tras el redondeo local. Si falta, basta el paso «Oferta especial» y el precio actual. |
| Invitación o giro en curso | Conservar la invitación de la ruleta. Un giro fallido permite reintentar sin anunciar un premio. |
| Premio confirmado y visible | **DESCUENTO DESBLOQUEADO** sustituye la etiqueta del premio en `WheelPrize`. Respetar `showDiscount`. Mantener la etiqueta al volver con el premio vigente. |
| Etapa `final` | **ÚLTIMA OPORTUNIDAD** exclusivamente cuando la etapa vigente sea `final`, incluso sin ruleta. Destacar el precio final. El tiempo transcurrido y el origen del enlace no determinan la etapa. |

Usar un punto o ícono de acento de la paleta actual. Una etiqueta por etapa, sin repetirla en el titular ni sumar contadores o escasez de unidades. Mantener los porcentajes junto al precio cuando correspondan.

- En `shared/locales/`, ajustar `post.introTitle` y el texto predeterminado `sections.postPurchase.finalTitle`. Para el segundo, usar una promesa distinta, por ejemplo «Súmalo a tu pedido al mejor precio». Respetar los textos personalizados.
- Usar claves propias de postcompra para las etiquetas. `post.discount` también aparece en `/oferta` y `wheel.off` en correos. Conservar esas claves, el `finalTitle` de `/oferta` y los textos del cuestionario.
- Aplicar mayúsculas con CSS según el idioma. Conservar los marcadores de cada cadena, con `{producto}` exactamente una vez en `post.introTitle`.

**Para avanzar**, comprobar las claves y marcadores directamente en los 42 archivos. El respaldo en inglés puede ocultar traducciones faltantes. Verificar textos largos y escrituras sin mayúsculas en `test/storefront-language.test.js`, `test/storefront-literals.test.js` y `test/post-purchase-wheel.test.js` según corresponda.

## Fase 2 · Concentrar la decisión en el modal

Trabajar en `src/storefront/PostPurchaseOfferCard.jsx` y `post-purchase.css`. Conservar «Compra confirmada» y «Oferta especial». Dar prioridad al titular y la descripción, mostrar una sola vista previa grande y evitar repetir la portada como miniatura si ya es la imagen principal. Sin contenido opcional, pasar del producto al precio sin huecos.

| Vista | Beneficios que se muestran |
| --- | --- |
| Modal inicial | Hasta tres títulos, en el orden del editor. |
| Premio inmediato (`won`) | Ninguno. Priorizar premio, producto, precio y acción. |
| Modal de descuento (`downsell` sin `won`) y modal final | Hasta tres títulos en cada uno. |
| Página `/post-purchase` | Hasta seis tarjetas con título y descripción disponible. Conservar el título y el subtítulo de la sección. |
| Formulario de cualquier etapa | El resumen compacto tiene prioridad. Omitir beneficios y presentación comercial. |

Aplicar el límite de tres al renderizar la lista del modal, después de localizar `postPurchaseBenefits.items`. Si la sección está desactivada, vacía o se omite por traducción incompleta, ocultar el bloque entero. Conservar los seis elementos en el editor, la página y las fuentes compartidas. Nunca generar beneficios.

**Zona de decisión.** Agrupar etiqueta, referencia tachada si existe, total y acción. En el modal de un clic, dejar el importe sobre el botón de compra inmediata y omitir la tarjeta en ese botón. Conservar «Usar otro medio de pago» y la protección en grabaciones. Mantener visibles el cierre, el rechazo y la acción habitual del formulario cuando corresponda.

Con `showPaymentNote` activo, mantener las dos aclaraciones donde aportan información. «Pago único · Sin suscripción» explica la frecuencia y «Es un cobro aparte. Tu pedido original no cambia» explica el alcance. Aprovechar las líneas existentes y mostrar cada mensaje una sola vez por vista. Mantener el resumen de pago breve.

Actualizar la prueba de `test/post-purchase-wheel.test.js` que hoy exige una miniatura junto a la descripción incluso cuando ya hay una portada grande. Verificar una sola portada con foto, miniatura opcional con video y ninguna imagen con `showCover` apagado. La descripción debe seguir visible en los tres casos.

**Para avanzar**, probar cero, uno, tres y seis beneficios, una sexta descripción sin traducir, sección apagada, nombre largo, portada rota y video vertical u horizontal. Verificar anclajes y borrador completo en `test/checkout-editor-render.test.js`. Abrir el formulario debe conservar el importe y dejar los campos al alcance.

## Fase 3 · Hacer visible lo ganado en /post-purchase

En `PostPurchasePitch` de `src/storefront/PostPurchasePage.jsx` y `WheelPrize` de `PostPurchaseWheel.jsx`, compartir la presentación del premio entre modal y página.

1. Al cerrar el modal, conservar la ruleta arriba y la miniatura que lleva al único reproductor o portada. Mantener la posición del video. Sin giro disponible, presentar el producto y la acción de compra según la etapa.
2. Al finalizar un giro exitoso, dejar la rueda detenida y reunir etiqueta, porcentaje, precio anterior si existe, nuevo total y botón. Resaltar brevemente el total una sola vez. Conservar el foco que recibe el premio y respetar movimiento reducido. Al recargar o volver por email, mostrar el resultado estable.
3. Debajo, presentar los beneficios como tarjetas compactas. Conservar la barra móvil cuando hay descuento y el botón sale de pantalla. Mantener accesible el pedido original incluso sin oferta.

**Para avanzar**, verificar en `test/post-purchase-wheel.test.js` y `test/post-purchase-return.test.js` el giro desde la página y el modal de salida, el error, el regreso y la etapa final sin ruleta. Usar la etapa visible y `postPurchaseAmounts` sin recalcular. El total debe coincidir en modal, página, barra y formulario. Si el precio cambia durante el pago, mostrarlo y esperar otra confirmación.

## Fase 4 · Verificar antes de publicar

- [x] **Móvil y escritorio en Chromium.** Probar 320×568, 375×667, 390×844, 568×320 y escritorio. Comparar alturas de 509 y 510 px a igual ancho móvil y revisar el modo compacto hasta 735 px. Con un clic activo e inactivo, texto largo, importe ancho y video, verificar que se pueda leer y operar todo. Desde 510 px, comprobar los 160 px mínimos del cuerpo desplazable. Si falta espacio, compactar la etiqueta o pasarla al cuerpo. En horizontal bajo, permitir desplazar todo el modal. Revisar teclado, foco, áreas seguras y entrega sin superposiciones.
- [ ] **Panel y tienda.** En `/panel/ofertas/:offerId/post-compra`, comprobar que el botón abre `/panel/ofertas/:offerId/checkout#postPurchaseBenefits` en otra pestaña, con Beneficios enfocado y Video VSL a continuación. Conservar cambios sin guardar, sin activar ni publicar. Comparar `PostPurchasePreview.jsx` con la tienda en dos mercados. Revisar `test/post-purchase-panel.test.js`.
- [ ] **Pago en desarrollo.** La vista previa solo simula. Repetir con Stripe de prueba la visita original, otro medio, compra sin guardar, recarga, vencimiento, rechazo con formulario al mismo precio y verificación 3DS pendiente. Conservar los bloqueos y la elegibilidad de `useQuickPostPurchase`. Revisar `test/post-purchase-one-click.test.js` y completar el [QA de recuperación](./qa-recuperacion-post-compra.md).
- [x] **Regresión.** Comprobar checkout principal y `/oferta`. Ejecutar `pnpm test`, `pnpm build` y `git diff --check`. Frenar la publicación ante fallos de aislamiento, precio, pago, interacción, entrega, ruleta o escrituras desde la vista previa.

**Salida y medición.** El [QA de un clic en desarrollo](./qa-post-compra-un-clic.md) ya existe. Confirmar qué versión está activa y separar los lanzamientos de un clic y del rediseño. Mantener estable `POST_PURCHASE_ONE_CLICK` durante la comparación. El cambio visual debe poder retirarse conservando la fase 0 y el acceso del panel.

Por mercado, comparar la proporción de compras principales elegibles con adicional pagado y el ingreso adicional por compra elegible, si los datos actuales lo permiten. Usar ventanas iguales que incluyan la recuperación por email. Registrar cambios de precio y campaña. Una comparación temporal orienta la decisión sin demostrar causalidad.
