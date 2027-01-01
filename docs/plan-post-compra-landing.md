# Plan: post-compra como landing con varias ofertas

Estado: **acordado, sin implementar** (2027-01-02). Se ejecuta después de probar en desarrollo la venta desde las apps. Este archivo es el plan; cuando se implemente, lo que valga pasa al README y a `context.md` y este archivo se borra.

## Por qué

La post-compra de hoy anda pero vende poco: ofrece un solo producto, en un modal, con ruleta y descuentos por etapas. La competencia ofrece hasta ocho productos en fila, cada uno en su página de texto. Además, la configuración actual (modal, video, beneficios, opciones de apertura, ruleta, emails) es difícil de mantener.

Se reemplaza todo eso por una **landing de post-compra**: un HTML que sube el vendedor por mercado, igual que la landing custom, y que Ateneo muestra entre la felicitación y la página de accesos. El HTML presenta y vende; Ateneo cobra, entrega y sabe qué compró cada uno.

## Decisiones tomadas con el dueño

1. **Varios productos de post-compra por oferta**, en fila, en el orden que tienen en el panel.
2. **La presentación es un HTML subido por mercado**, con borrador y publicación, como la landing custom. Se elimina toda la configuración actual de post-compra del checkout.
3. **Un mercado sin landing publicada no tiene post-compra**: pasa de la felicitación a los accesos.
4. **Dos precios por producto y por mercado:** el normal y el de rescate. La ruleta, si existe, es un dibujo del HTML.
5. **El precio de rescate solo vale después de rechazar ese producto.** El rechazo queda guardado en la compra.
6. **Un cobro por cada oferta aceptada**, en el momento. Sin carrito.
7. **Cobro en un clic por defecto; si no se puede, el formulario de pago de Ateneo.**
8. **Confirmación de Ateneo con cuenta regresiva:** al aceptar, una hoja propia con producto, importe y tarjeta. Se confirma sola a los 5 segundos. Tiene «Cancelar».
9. **Un «no» fácil de encontrar** en cada oferta, y además un link fijo de Ateneo «Ir a mis accesos», fuera del HTML.
10. **Se ve una sola vez, al pagar.** Terminada o salteada la fila, no vuelve a aparecer. Quien entra después desde el email de entrega va directo a sus accesos.
11. **Se eliminan los descuentos por etapas y la ruleta de Ateneo**, y con ellos los **emails comerciales de post-compra**.
12. **El botón «Copiar prompt»** de la pantalla nueva le explica al agente todo el formato de este plan.

## Cómo queda el recorrido

1. Pago principal confirmado → felicitación, como hoy.
2. Si el mercado tiene landing de post-compra publicada, hay al menos una oferta disponible y la fila no se terminó: la landing ocupa la pantalla, con el link fijo «Ir a mis accesos».
3. En cada oferta, el HTML le avisa a Ateneo **aceptó la oferta N** o **rechazó la oferta N**.
4. Al aceptar: hoja de confirmación de Ateneo. Con tarjeta recordada, cuenta regresiva de 5 s y cobro en un clic. Sin ella, el formulario de pago.
5. Ateneo le responde al HTML cómo terminó (cobrado, cancelado o falló) y el HTML avanza, moviendo la barra de avance.
6. El orden es fijo, como en la referencia del dueño:
   - Oferta 1. Si dice **sí**, se cobra y pasa a la oferta 2.
   - Si dice **no**, ve el rescate 1: la misma oferta a su precio de rescate. Diga sí o diga no, pasa a la oferta 2.
   - Así con cada oferta que haya.
7. Cada rechazo queda guardado en el servidor: es lo que habilita cobrar el precio de rescate y lo que permite retomar la fila en el lugar correcto.
8. Al llegar al final, o al tocar «Ir a mis accesos» (siempre visible, abajo), la fila queda terminada:
   - **Si no compró ninguna oferta:** se abre la página de accesos, como hoy.
   - **Si compró al menos una:** se muestra otra vez la felicitación y después la página de accesos con todo lo comprado, la compra principal y los adicionales juntos.

## El contrato del HTML

Se copia la mecánica de la landing custom (`shared/custom-landing.js`): fragmento de HTML de hasta 400 KB, iframe aislado con el mismo `sandbox`, sin storage ni formularios, precios como variables.

- **Ofertas por su lugar:** oferta 1, oferta 2… según el orden de los productos de post-compra. El mismo HTML sirve de molde para otra oferta.
- **Precios por oferta**, que Ateneo escribe en la moneda en que pagó el comprador: precio, precio tachado, ahorro y precio de rescate de cada lugar. Ningún importe a mano.
- **Botones:** enlaces con un destino fijo por acción y por lugar (aceptar, aceptar al precio de rescate, rechazar), igual que hoy el botón de compra es `<a href="/checkout">`.
- **Lo que el HTML recibe:** al cargar, qué ofertas están disponibles para ese comprador (las que ya tiene o no se venden en ese mercado se saltean) y cuáles ya rechazó. Después de cada acción, el resultado. Es el primer mensaje de Ateneo hacia un iframe: hoy solo existen del iframe hacia Ateneo.
- **Lo que el HTML no hace:** no cobra, no pide tarjeta, no muestra la confirmación, no decide precios.
- **Validación al subir:** variables conocidas y solo de lugares que existen; botón de aceptar y de rechazar para cada oferta que presenta; el «no» no puede faltar.

## Qué se elimina

| Qué | Dónde |
|---|---|
| Modal, texto de venta, tarjeta de oferta y su CSS | `PostPurchaseModal.jsx`, `PostPurchasePage.jsx`, `PostPurchaseOfferCard.jsx`, `PostPurchaseLabel.jsx`, `post-purchase-funnel.js`, `post-purchase.css` |
| Ruleta | `PostPurchaseWheel.jsx`, `post_purchase.spin`, textos `wheel` |
| Etapas de precio y descuento final | `buildPostPurchaseOrder`, `unlockedStage`, `stageUnlocked`, `offers.postPurchase.downsellPercent` |
| Opciones de post-compra del editor del checkout | `CheckoutEditor.jsx`, `PostPurchasePreview.jsx`, `postOptions`, `popupOptions` de post-compra, `postPurchaseBenefits`, `postPurchaseVideo` |
| Secuencia de emails comerciales y ayuda de pago | `post_purchase_emails.ts` (salvo la baja, que también usan los carritos), `POST_STEPS`, `postPurchaseEmail` |
| Flujo «post» del reporte de recuperación | `recovery_report.ts`, pantallas de recuperación |
| Interruptor «post-compra activa» de la oferta | `offers.postPurchase.enabled`, `hidePostPurchase` |

Cuidado con lo compartido, que **no** se elimina: `PlainTitle` y las clases `offer-dialog` que usa `/oferta`; la baja de emails; `discountedPrice` y `mainDiscountPrices` del descuento del producto principal; los dos eventos de compra del Pixel que viven en `post_purchase.ts`.

Los campos viejos del esquema (`postSpunAt`, `postFinalAt`, `postSchedule`, la tabla `postPurchaseEmails`) quedan como opcionales y sin lectores, para que el esquema valide contra los datos que ya existen. Los emails ya programados no hacen nada al dispararse.

## Qué se construye

| Pieza | Apoyada en |
|---|---|
| Varios productos de rol post-compra (límite 10, como los extras) | `ROLE_LIMITS`, `position` y `products.reorder`, que ya existen |
| Precio de rescate por producto y mercado | `storePrice`, `cleanPrices`, `StorePricesPage.jsx` (una columna más, menor que el precio) |
| Estado de la fila en la compra original: qué rechazó y si la terminó | Campos opcionales nuevos en `orders` |
| «Qué oferta puede comprar este comprador y a qué precio», por producto | Reemplaza a `currentPostPurchase`; una sola función para la página, el cobro y el webhook |
| Cobro que elige producto, normal o de rescate | `startPostPurchase`, `createPostPurchaseOrder`, `quickPostPurchaseQuote` |
| Landing de post-compra: tipo nuevo, borrador, publicación, subida por el agente | `landings`, `customLandingHtml`, `custom_landings.ts`, rutas de `http.ts` |
| Pantalla del comprador: marco, mensajes, hoja de confirmación, salida | `CustomFrame`, `useQuickPostPurchase`, `SessionPayment` |
| Pantalla del panel con vista previa y «Copiar prompt» | `CustomLandingPage.jsx`, `usePromptCopy`, `custom-landing-prompt.js` |

## Puntos delicados

1. **El cobro en un clic hoy es de un solo uso y tiene que dejar de serlo.** Hoy, al cobrar, olvida la tarjeta en el navegador y navega al recibo del adicional. Regla nueva: la tarjeta recordada no se olvida al cobrar; se olvida a los 30 minutos del pago principal, y mientras tanto sirve para todas las ofertas de la fila sin salir de la landing.
2. **El formulario de pago se va de la página y la fila tiene que seguir.** Al pagar con el formulario, Stripe navega al recibo del adicional. Regla nueva: se vuelve a la landing de la compra original, en la oferta siguiente y con la barra de avance donde corresponde. Por eso el avance y lo cobrado se guardan en el servidor, no en el HTML.
3. **Sin un clic, aparece el formulario normal.** El cobro en un clic solo vale con tarjeta y con «recordar» tildado. Quien pagó con Apple Pay o Google Pay, o destildó recordar, ve el formulario de pago de siempre en cada oferta que acepte.
4. **La confirmación automática y los cobros repetidos cambian lo que Stripe revisó.** El consentimiento actual tiene una versión (`CONSENT_VERSION`) y su texto habla de un cobro. Antes de activar en producción: revisar el texto, subir la versión y escribirle a Stripe.
5. **«Ya lo compró» pasa a ser por producto.** Hoy cualquier adicional comprado cierra toda la post-compra y un segundo pago se retiene como duplicado (`tookPostPurchase`, `offerAlreadyBought`).
6. **La venta desde las apps cambia de regla.** Hoy vende el post-compra «habilitado, al precio desbloqueado». Pasa a vender cada producto de post-compra con precio, al precio normal. El de rescate es solo de la fila. Hay que actualizar `app_checkout.ts` y `docs/venta-desde-apps.md`.
7. **Varios cobros seguidos en la misma tarjeta** pueden hacer que un banco frene alguno. Un cobro frenado no corta la fila: el HTML recibe «falló» y sigue.
8. **Analíticas:** la aceptación pasa a medirse por oferta, y «tomó la post-compra» es «compró al menos una».

## Etapas

Cada una deja el proyecto funcionando, con `pnpm test` y `pnpm build` en verde.

1. **Sacar descuentos y emails.** Ruleta, etapas, descuento final, secuencia comercial y sus pantallas. La post-compra de hoy queda con un producto a precio único. Es la etapa que más código borra.
2. **La fila en el servidor.** Varios productos, precio de rescate, rechazos guardados, la regla por producto y el cobro que elige producto. La pantalla actual muestra la primera oferta disponible, como paso intermedio.
3. **La landing de post-compra.** Tipo nuevo, subida, validación, variables por oferta, borrador y publicación, pantalla del panel con vista previa y el prompt.
4. **La pantalla del comprador.** Marco, mensajes en los dos sentidos, hoja de confirmación con cuenta regresiva, formulario de respaldo, link de salida y vuelta a los accesos. Se borran el modal y la configuración del editor.
5. **Lo que cuelga.** Analíticas por oferta, panel de ventas, venta desde las apps, textos en todos los idiomas, README, `context.md`, `AGENTS.md` y la guía de las apps.
6. **Prueba real en desarrollo**, con una landing de ocho ofertas: un clic, formulario, billetera, rechazo y rescate, banco que frena un cobro, recarga a mitad de la fila, salida y vuelta desde el email de entrega.

## Decisiones de `context.md` que cambian

- «Una oferta tiene un producto de post-compra» → varios, en fila.
- «Al rechazarla aparece una ruleta con el descuento» y «cae siempre en el mismo premio» → se eliminan; el rescate es un segundo precio.
- «La post-compra es la página» → es una landing propia antes de la página de accesos.
- «Post-compra. Hasta cuatro emails…» → se elimina la secuencia.
- «Recordar la tarjeta» y el cobro en un clic → valen para varios cobros de la fila.

## Antes de empezar

- La venta desde las apps, probada en desarrollo.
- El cobro en un clic, probado y prendido en desarrollo: la fila depende de él.

## Lo que no se puede probar sin el dueño

Pagos reales, billeteras, la verificación del banco, un banco que frena cobros repetidos y la respuesta de Stripe sobre la confirmación automática.
