# QA autónomo: checkouts alineados con el principal

**Pendiente.** Lo ejecuta un agente después de publicar. Cubre el cambio que alinea la oferta de salida (`/oferta`), el reintento y la poscompra con el checkout principal: formulario abierto en Tarjeta, pago exprés arriba y solo email. Complementa el [QA del checkout](qa-checkout.md), que compara el diseño.

Tiene tres partes: **A** en el entorno de prueba, con pagos de prueba; **B** en producción, solo lectura; **C** lo que queda para una persona con dispositivos reales.

## Reglas para quien lo ejecuta

- **Pagos de prueba solo en `localhost`**, contra el backend de prueba y Stripe en modo de prueba, con las tarjetas de prueba publicadas por Stripe. Nunca escribir datos de tarjeta en producción ni en un dominio publicado.
- **Producción es solo lectura:** abrir páginas y mirar. No escribir email, no enviar formularios, no pagar.
- **Emails:** siempre `dev+qa-<caso>-<mmdd-hhmm>@aibaze.agency`. El sufijo de fecha es obligatorio: un email que ya compró no vuelve a ver la poscompra y su segundo pago queda en revisión por duplicado.
- **Link:** abrir su ventana, escribir en un campo y cerrarla. Completar un pago con Link exige crear una cuenta y necesita permiso explícito.
- **Sin deploy, commit ni push.** No iniciar sesión en el panel: los datos se comprueban leyendo las tablas con la CLI de Convex.
- **Detenerse y avisar** ante un cobro incorrecto o duplicado, una entrega a otro email, o un pago que el formulario bloquea con «No pudimos confirmar tu pago». No corregir código sin aprobación.

## Parte A — Entorno de prueba

### A0. Preparación

1. Confirmar que el backend de prueba tiene este código. `npx convex function-spec` debe listar `checkout.js:setDeliveryEmail`. Si falta, el entorno está atrasado: pedir `pnpm run deploy-no-commit` y parar.
2. Levantar el sitio con la configuración `vite` de `.claude/launch.json` y abrir `http://localhost:5179`.
3. Comprobar que Stripe está en modo de prueba: aparece el botón de herramientas de Stripe en la esquina de la página.
4. Mercado de prueba: `la-biblia-del-split` (español). Repetir A1 y A4 en `o-vivlao-dao-splitinio` (portugués) para ver los textos en otro idioma.
5. Anotar en el informe la fecha, el commit (`git rev-parse --short HEAD`) y el navegador.

Tarjetas de prueba de Stripe, con vencimiento `12/34`, código `123` y postal `10001`:

| Uso | Número |
|---|---|
| Pago aprobado | `4242 4242 4242 4242` |
| Rechazo | `4000 0000 0000 0002` |
| Pide autenticación (3DS) | `4000 0025 0000 3155` |

Después de un pago aprobado Stripe redirige al dominio publicado del entorno de prueba. Copiar el `session_id` de esa dirección y abrir `http://localhost:5179/l/<mercado>/post-purchase?session_id=…` en la misma pestaña, sin tocar nada en el dominio publicado.

### A1 a A10. Casos

Cada caso se mira en **390 × 844** y **1366 × 768**. Para cada uno: captura, consola sin errores nuevos y la comprobación de datos indicada. En `localhost` aparece un error de CORS de `get-session` que es conocido y no cuenta.

| # | Caso | Email | Pasos | Se espera |
|---|---|---|---|---|
| A1 | Principal, tarjeta | `dev+qa-principal-…` | Abrir `/l/<mercado>/checkout`, escribir el email, pagar con la tarjeta aprobada | Botones exprés arriba del email. Solo se pide email. El formulario abre en Tarjeta con sus campos. Pago aprobado y página «Compra confirmada» |
| A2 | Principal, rechazo y reintento | `dev+qa-rechazo-…` | Pagar con la tarjeta de rechazo y después con la aprobada | Aviso de rechazo dentro del formulario, sin salir de la página. El segundo intento aprueba el mismo pedido, sin crear otro |
| A3 | Principal, 3DS | `dev+qa-3ds-…` | Pagar con la tarjeta 3DS y completar la autenticación | La ventana de autenticación recibe clics. Pago aprobado |
| A4 | Oferta de salida | `dev+qa-oferta-…` | Abrir `/l/<mercado>/oferta`, «Quiero la oferta con descuento», escribir el email, pagar | **No hay campo Nombre.** Botones exprés arriba del email. Formulario abierto en Tarjeta. Pago aprobado al precio con descuento |
| A5 | Oferta, segundo descuento | `dev+qa-oferta-final-…` | En `/oferta`, «Todavía no», aceptar la propuesta final, pagar | Igual que A4, al precio final |
| A6 | Poscompra, tarjeta | el de A1 | En la página de A1 esperar el modal, aceptar la oferta, pagar | Botones exprés arriba de «Medio de pago». Sin campo de email ni de nombre. Formulario abierto en Tarjeta. Pago aprobado sin cerrar el modal antes de tiempo |
| A7 | Poscompra, 3DS dentro del modal | `dev+qa-poscompra-3ds-…` | Repetir A1 con este email, abrir el modal y pagar con la tarjeta 3DS | La autenticación se abre encima del modal, recibe clics y foco, y el modal no se cierra. Pago aprobado |
| A8 | Link sobre cada formulario | sin pago | En el principal, en `/oferta` y en el modal de poscompra: tocar el botón de Link, escribir en un campo, cerrar | La ventana recibe clics y teclado. Al cerrarla el formulario sigue intacto, sin error y con el botón de pago habilitado. En poscompra el modal sigue abierto |
| A9 | Poscompra con ruleta | el de A3 | En la página de A3 cerrar el modal con «No, gracias», girar la ruleta, aceptar y pagar | El formulario con descuento se ve igual que en A6. Pago aprobado al precio de la ruleta |
| A10 | Reintento tras volver de una autorización | `dev+qa-reintento-…` | En el principal elegir un medio con redirección (Cash App Pay o Klarna), pagar, marcar el pago como fallido en la página de prueba de Stripe, volver y abrir la misma dirección en `localhost` | Aparece el formulario de reintento con botones exprés arriba, solo email y abierto en Tarjeta. Pagar con la tarjeta aprobada confirma el mismo pedido |

A10 depende de qué medios con redirección ofrezca el entorno de prueba. Si no hay ninguno, anotarlo como «No verificable». En la corrida del 24/12/2026 no se pudo: Cash App Pay muestra un código QR en vez de redirigir, y Klarna y Amazon Pay piden una cuenta propia.

Para escribir dentro del formulario de Stripe el navegador tiene que estar a su tamaño real: con un tamaño emulado los clics no entran en el formulario. La vista de 390 × 844 sirve para mirar, y los pagos se hacen al tamaño del panel. Después de completar el email, volver a ubicar los campos de tarjeta antes de escribir: un texto tipeado sin foco en Stripe cae en el campo de email.

### Comprobación de datos

Leer las tablas con `npx convex data orders --limit 30 --order desc --format jsonArray` y lo mismo con `transactions`. Filtrar por los emails `dev+qa-` de esta corrida.

- **A1, A3:** pedido `paid`, `buyer.email` igual al escrito, sin `parentOrderId`.
- **A2:** un solo pedido para ese email, `paid`. En su transacción, `paymentAttempts` muestra el rechazo y después la confirmación.
- **A4, A5:** pedido `paid` con `downsell: true` (y `finalDownsell: true` en A5), `buyer.email` igual al escrito y total con descuento.
- **A6, A7, A9:** pedido hijo `paid` con `parentOrderId` del pedido principal y el mismo `buyer.email` que la compra principal.
- **A10:** un solo pedido para ese email, `paid`.
- **En todos:** ninguna transacción pagada conserva `deliveryEmail`, y no hay pedidos en `needs_review`.

Los correos de entrega llegan a la casilla de `dev@aibaze.agency`. El agente no puede leerla: queda en la parte C.

### Casos que no se prueban a mano

- **Sesión vieja que exige nombre:** no se puede abrir una desde el formulario nuevo. Está cubierta por `test/checkout-interaction.test.js` y `test/downsell.test.js`.
- **Evento de Meta del pago exprés:** el entorno de prueba no tiene píxel. Está cubierto por `test/checkout-interaction.test.js`.

## Parte B — Producción, solo lectura

Ejecutar cuando el cambio esté en `main` y el deploy haya terminado.

1. **Versión.** Confirmar con `git log origin/main -1` que el commit publicado incluye el cambio.
2. **Principal.** Abrir [el checkout de VRF](https://ateneolearning.store/l/maestria-del-vrf-2027/checkout) en 390 × 844 y 1366 × 768. Esperar a que cargue Stripe. Comprobar que hay botones exprés arriba del email, que solo se pide email y que el formulario abre en Tarjeta con sus campos. No escribir nada.
3. **Oferta.** Abrir `/l/maestria-del-vrf-2027/oferta` y tocar el botón que abre el pago. Comprobar que no hay campo Nombre, que hay botones exprés arriba del email y que abre en Tarjeta. No escribir nada.
4. **Chrome real.** Si Claude in Chrome está conectado, repetir 2 y 3 ahí. Es donde existe Google Pay: tiene que aparecer **arriba, en los botones exprés**, y el formulario tiene que seguir abierto en Tarjeta. Este es el caso que originó el cambio.
5. **Sentry.** Con la skill [ateneo-sentry](../.agents/skills/ateneo-sentry/SKILL.md), revisar los issues nuevos o reabiertos desde el deploy. Mirar en particular:
   - `cause:stripe-confirm` con `payment_method:google_pay` o `payment_method:apple_pay`.
   - Eventos con `stage:oferta` o `stage:post-purchase`.
   - Que [ATENEO-LEARNING-8](https://ateneo-z2.sentry.io/issues/7912679013/) no sume eventos nuevos de «Introduce los datos de tu tarjeta.» en la versión publicada.
6. **Poscompra en producción.** No se puede abrir sin un pedido pagado. Queda en la parte C.

Abrir el checkout o la oferta crea un pedido pendiente que vence solo. No cuenta como venta.

## Parte C — Para una persona

- **Google Pay** en Chrome de Android y de escritorio, y **Apple Pay** en Safari de iPhone: pagar por los botones exprés en el principal, en `/oferta` y en la poscompra.
- **Dos billeteras a la vez en el modal de poscompra** en escritorio: comprobar que entran en una fila dentro del ancho del modal.
- **Google Pay en escritorio con el modal de poscompra abierto:** tocar fuera del modal mientras la ventana de Google Pay está abierta. Hoy el modal se cierra y ese pago queda sin terminar; anotar si molesta en la práctica.
- **Un pago completo con Link.**
- **Casilla `dev@aibaze.agency`:** un correo de entrega por cada pago aprobado de la parte A, dirigido al email del caso, y ninguno por los pagos rechazados.
- **Una compra real en producción** con su devolución, para ver la poscompra con el pedido pagado.

## Informe

Entregar una tabla con una fila por caso: estado («Cumple», «No cumple» o «No verificable»), lo observado y la captura. Separar lo que falló de lo que no se pudo probar y decir por qué. Si algo no cumple, dar el pedido, la sesión de Stripe de prueba y el paso exacto para repetirlo.
