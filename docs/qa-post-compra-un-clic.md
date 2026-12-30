# QA de post-compra en un clic

**29 de diciembre de 2026 · Desarrollo · La biblia del split · Horas en UTC**

[Mercado de prueba](https://adorable-viper-776.convex.site/l/la-biblia-del-split/checkout) · [Órdenes](https://dashboard.convex.dev/t/dev-34252/ateneo-learning-dev/adorable-viper-776/data?table=orders) · [Transacciones](https://dashboard.convex.dev/t/dev-34252/ateneo-learning-dev/adorable-viper-776/data?table=transactions) · [Stripe sandbox](https://dashboard.stripe.com/acct_1UbL94JBJn0M0Ut7/test/payments)

**Resultado.** La corrida original registró 26 cobros de prueba por USD 601,75. Las cinco pruebas adicionales de reintentos sumaron USD 70. En total se registraron **31 cobros por USD 671,75**. No se detectaron cobros duplicados ni diferencias entre el precio mostrado y el cobrado. El envío de emails estaba desactivado en desarrollo.

Se usó `POST_PURCHASE_ONE_CLICK=test` como apagado por indicación de Tomas y `true` como encendido. Quedó sin probar la variable ausente. Se usó Stripe en modo de prueba en el proyecto `ateneo-learning-dev`, despliegue `adorable-viper-776`.

Para el comportamiento vigente de «No recordarme» y «Recordarme», ver la [regresión del 30 de diciembre](#preferencia-de-guardado-en-desarrollo). Cambió la expectativa de B4.

## Resultado por caso

La columna móvil corresponde al ancho de 375 px en el navegador integrado. El agente de usuario siguió siendo el de escritorio. ✓ indica cobertura del flujo indicado y — indica que no se informa una prueba separada. Los resultados de pago se distinguen de la entrega por email.

| Caso | Móvil | Escritorio | Resultado | Evidencia y alcance |
|---|:---:|:---:|---|---|
| A1 · Principal apagado | ✓ | ✓ | Pasa el pago | A1-M y A1-E. Sin aviso de guardado y sin consentimiento registrado. |
| A2 · Adicional apagado | ✓ | ✓ | Pasa | A2-M y A2-E. Formulario común, USD 39 cada uno. |
| B1 · Elección de guardado | ✓ | ✓ | Pasa con tarjeta | Aviso y opción de pagar sin guardar. Las filas de pago no acreditan por sí solas el comportamiento de cada billetera. |
| B2 · Guardar | ✓ | ✓ | Pasa | B2, B2-M y B2-E registraron consentimiento. Se reservó B2 para observar la expiración. |
| B3 · Sin guardar | — | ✓ | Pasa | Consentimiento explícito en false. La oferta no mostró tarjeta. |
| B4 · Enter en email | — | ✓ | Pasa | Consentimiento en false y sin visita guardada en la lectura posterior. |
| B5 · Oferta de salida | — | ✓ | Pasa | Pago de USD 10,50 con consentimiento. |
| B6 · 3DS en principal | — | ✓ | Pasa | Pago autenticado. La orden adicional C5-A referencia a B6. |
| B7 · Fondos insuficientes | — | ✓ | Pasa | Se registró `decline_reported` y un solo cobro posterior por USD 14. |
| C1 · Un clic | ✓ | ✓ | Pasa | C1-M y C1-E son hijas rápidas pagadas por USD 39 cada una. |
| C2 · Ruleta | — | ✓ | Pasa | C2 cobró USD 29,25 con el descuento del 25 % sobre USD 39. |
| C3 · Otro medio | — | ✓ | Pasa | Una hija pagada por USD 39 mediante el formulario común. |
| C4 · Visita original | — | ✓ | Parcial | Tras recargar se ofreció el formulario común. C4-F venció sin pago. Queda sin verificar el acceso desde el correo. |
| C5 · 3DS en adicional | — | ✓ | Pasa | C5-A aprobó. En la rama de rechazo, C5-F venció y C5-R cobró una vez. |
| C6 · Corte de red | — | — | Sin probar | No se simuló la pérdida de conexión durante la confirmación. |
| C7 · Apagar luego de pagar | — | ✓ | Pasa con `test` | C7-P se pagó con guardado. Al apagar, C7 usó el formulario común y se verificó la limpieza al vencer la ventana de 30 minutos. |
| C8 · Expiración | — | ✓ | Pasa | En B2 se observó el vencimiento a los 30 minutos. En B2 y C7-P se comprobó la desvinculación en Stripe y la ausencia posterior de `cardVisit` en Convex. |
| D1 · Precio con el formulario abierto | — | ✓ | Pasa | D1-F venció sin pago a USD 39. Tras actualizar y reintentar, D1 cobró USD 40. Se restauró el precio de USD 39. |
| E · Permisos de clave restringida | — | — | No aplica | El entorno usó una clave de prueba estándar. No se comprobó una clave restringida. |

## Filas de Convex por compra

El extracto combina `orders` y `transactions`. La clave de consulta es `orders._id = transactions.orderId`. La grilla de órdenes mostró el ID propio como «Document ID», por lo que se tomó el valor de `transactions.orderId` y se emparejaron ambas vistas por hora de creación, importe y relación con la orden principal. El alias es la parte de la dirección de prueba entre `dev+` y la arroba. Las horas corresponden al 29 de diciembre UTC, aunque el dashboard en UTC+7 mostraba el 30.

- Las 31 órdenes pagadas se dividen en 21 principales por USD 290,50 y 10 adicionales por USD 381,25. Cuatro adicionales usaron un clic por un total de USD 146,25.
- Las columnas de importe expresan centavos de USD. `orders.total` coincidió con `transactions.amount` en las filas incluidas. En una fila vencida, el importe muestra el precio del intento y queda fuera de la suma cobrada.
- Se conserva la diferencia entre un `false` explícito y un campo ausente (—). Para `cardVisit` solo se documenta presencia o ausencia. Se omiten direcciones IP, datos de sesión, claves privadas y datos de tarjeta.

### Órdenes principales de la corrida original

Todas tienen `orders.status=paid`, sin `parentOrderId` ni `quickCheckout`. La columna de consentimiento corresponde a `transactions.cardConsent.granted`. En estas filas `cardVisit` ya estaba ausente al releer la tabla. Las cinco principales adicionales están en la sección de reintentos.

| Caso | Alias | orderId | total = amount | paidAt UTC | Consentimiento |
|---|---|---|---:|---|---|
| A1-E | a1-escritorio | `jx76ah2kp06j278pd953b6yxn18n173t` | 1400 | 19:41:34 | — |
| A1-M | a1-movil | `jx73441x2k4g89z7gn3ebjpc9d8n11er` | 1400 | 19:42:23 | — |
| B2 | b2-guardar | `jx7e5g5sd5vevwas0rcjt1fd9d8n103e` | 1400 | 19:47:44 | true |
| B2-M | b2-movil | `jx79xh58tebbxkd8fh2j39hexs8n1m36` | 1400 | 19:52:53 | true |
| B2-E | c1-escritorio | `jx78hencf9asjtdzjc9wh45dcx8n05n4` | 1400 | 19:54:47 | true |
| B3 | b3-sin-guardar | `jx7ehjg9cjv9g1qh3ayx68zytn8n12ky` | 1400 | 19:57:24 | false |
| B4 | b4-enter | `jx7094s3g6w1bfq6p0s39tbc6s8n1mrg` | 1400 | 19:58:04 | false |
| B6 | b6-3ds | `jx7e6a6k22mjznr6s07r0yg1px8n1ck1` | 1400 | 20:00:28 | true |
| B5 | b5-oferta | `jx7azmm1kqwb4b65vr9w14x32s8n1fcg` | 1050 | 20:00:40 | true |
| B7 | b7-rechazo | `jx790efjj1jexb2szsha4s9me18n0cz7` | 1400 | 20:02:03 | true |
| C2-P | c2-ruleta | `jx770xjdz76wh9yd1rw77msb9s8n1g6h` | 1400 | 20:03:54 | true |
| C3-P | c3-otro-medio | `jx7cvz6akrmagmbtvjp8y42tv58n1b11` | 1400 | 20:04:54 | true |
| C4 | c4-visita | `jx76eqp2d25mksas500y5gcxds8n0qk4` | 1400 | 20:06:30 | true |
| C5-P | c5-fallo | `jx757af4pq701nxfhrzzzy29rd8n0frv` | 1400 | 20:07:24 | true |
| D1-P | d1-precio | `jx7080k709n8pp9bead7r22z8n8n18q7` | 1400 | 20:08:44 | false |
| C7-P | c7-apagado | `jx74c7kjka3bwhb2bdmprzm99x8n0sta` | 1400 | 20:10:11 | true |

### Órdenes adicionales y transacciones asociadas

La columna padre conserva el valor de `orders.parentOrderId`. El estado pertenece a `orders.status`, la marca rápida a `orders.quickCheckout` y la hora a `transactions.paidAt`. Para C4-F, C5-F y D1-F se comprobó la ausencia de `paidAt`.

| Caso | orderId | Padre · parentOrderId | Estado | total = amount | Rápida | paidAt UTC |
|---|---|---|---|---:|---|---|
| A2-E | `jx7a96pe6vzdgp8sqn5t95sqy18n0yqx` | A1-E · `jx76ah2kp06j278pd953b6yxn18n173t` | paid | 3900 | — | 19:42:01 |
| A2-M | `jx7f1kg44e2abynjb7vcnpvsa58n1zkr` | A1-M · `jx73441x2k4g89z7gn3ebjpc9d8n11er` | paid | 3900 | — | 19:44:09 |
| C1-M | `jx752bzm9q5ccbyvwy0s574crn8n1j09` | B2-M · `jx79xh58tebbxkd8fh2j39hexs8n1m36` | paid | 3900 | true | 19:53:49 |
| C1-E | `jx714knq1ae9gh4vgjjjbc7cwd8n11sh` | B2-E · `jx78hencf9asjtdzjc9wh45dcx8n05n4` | paid | 3900 | true | 19:56:11 |
| C5-A | `jx748kmz5fnrpzrs4jzmehkkv58n1b7x` | B6 · `jx7e6a6k22mjznr6s07r0yg1px8n1ck1` | paid | 3900 | true | 20:03:16 |
| C2 | `jx72rpm3dvxj5rv716p67530h58n1yc8` | C2-P · `jx770xjdz76wh9yd1rw77msb9s8n1g6h` | paid | 2925 | true | 20:04:55 |
| C3 | `jx7dx283412af8nnfs6d8zfck58n1wk5` | C3-P · `jx7cvz6akrmagmbtvjp8y42tv58n1b11` | paid | 3900 | — | 20:06:04 |
| C4-F | `jx7fpynpqbqk49ga3wg1zhy6cn8n0376` | C4 · `jx76eqp2d25mksas500y5gcxds8n0qk4` | expired | 3900 | — | — |
| C5-F | `jx71jvb1qhgrnp49eey9498ccx8n1kmc` | C5-P · `jx757af4pq701nxfhrzzzy29rd8n0frv` | expired | 3900 | true | — |
| C5-R | `jx769qf5pdhfagkkxb0kd6mhth8n0jz9` | C5-P · `jx757af4pq701nxfhrzzzy29rd8n0frv` | paid | 3900 | — | 20:08:15 |
| D1-F | `jx7a433st2wg633yv7tgtv0zxx8n0651` | D1-P · `jx7080k709n8pp9bead7r22z8n8n18q7` | expired | 3900 | — | — |
| D1 | `jx74nyqn2492dbw2sgxdd11st18n18gb` | D1-P · `jx7080k709n8pp9bead7r22z8n8n18q7` | paid | 4000 | — | 20:09:28 |
| C7 | `jx7195kdgb80vhv15m6gaw3npx8n1zz0` | C7-P · `jx74c7kjka3bwhb2bdmprzm99x8n0sta` | paid | 3900 | — | 20:19:58 |

**Cómo interpretar los intentos vencidos**

- **C4-F** se creó a las 20:06:43. Se abrió el formulario y no hubo pago adicional.
- **C5-F** se creó a las 20:07:34. La transacción rápida mostró `unconfirmed`. Tras fallar 3DS, la misma compra principal pasó al formulario común y solo C5-R registró un pago.
- **D1-F** se creó a las 20:08:59. La nueva orden D1 conservó la misma orden padre y registró el precio actualizado. La diferencia de USD 1 no generó un segundo cargo.

**Límite de la lectura.** `paidAt` corresponde al procesamiento del pago en Convex. El inicio de la ventana depende de `stripePaidEventAt`. La lectura adicional del dashboard se interrumpió antes de obtener ese campo y `quickConfirmAt` por fila. La verificación de C8 se hizo durante el flujo. El estado `paid` del cuadro se tomó de las órdenes y se contrastó con `paidAt` y los cobros de prueba.

## Reintentos del checkout principal

Los cinco casos terminaron con un único cobro de USD 14 cada uno. Las columnas de intentos distinguen las veces que el comprador envió el formulario de los intentos de pago que mostró el panel de Ateneo. Un error de formato puede detener el envío antes de que llegue a Stripe.

| Caso y alias de prueba | Secuencia en el navegador | Envíos | Intentos en Ateneo | Resultado |
|---|---|---:|---:|---|
| R1 · retry-email2 | Email sin arroba → corregir solo el email | 2 | 1 | Pasa. Conservó la tarjeta y guardó el email correcto. |
| R2 · retry-tarjeta3 | Número incompleto → fondos insuficientes → tarjeta válida | 3 | 2 | Pasa. Permitió cambiar solo el número. |
| R3 · retry-mixto3 | Email con doble arroba → email válido y fondos insuficientes → cambiar email y tarjeta | 3 | 2 | Pasa. Stripe y Ateneo registraron el email final. |
| R4 · retry-banco3 | Fondos insuficientes → repetir sin cambios → tarjeta válida | 3 | 2 | Pasa. Stripe registró un rechazo y un éxito. |
| R5 · retry-stripe3 | Fondos insuficientes → falla de autenticación 3DS → tarjeta válida | 3 | 3 | Pasa. Stripe registró tres confirmaciones y un único cobro. |

En R2–R5 el botón de post-compra mostró la Visa terminada en 4242 que aprobó el pago. En R1 no se mostró la elección de guardado. Se verificaron errores de formato y cambios de dirección antes de pagar. No se comprobó la existencia de una casilla con formato válido ni la recepción del correo.

### Evidencia de los reintentos

Extracto de `transactions` vinculado a Stripe. La hora corresponde a `paidAt`. La columna de observación muestra el primer `paymentAttempts.kind` visible, no el historial completo. Los cinco registros pagados tenían `amount=1400`, `currency=USD`, `livemode=false` y `email.status=failed`. El fallo del correo es esperable en este entorno. Se indica únicamente la presencia de `cardVisit` en la lectura posterior al pago, dentro de la ventana de 30 minutos.

| Caso | orderId | paidAt | Observación | cardConsent.granted | cardVisit | Stripe |
|---|---|---|---|---|---|---|
| R1 | `jx71tm2q09jq6s1c8xe7k7ag318n1nb6` | 20:45:09 | email | Ausente | Ausente | [pi_3Us7GaJBJn0M0Ut70EfpqGHz](https://dashboard.stripe.com/acct_1UbL94JBJn0M0Ut7/test/payments/pi_3Us7GaJBJn0M0Ut70EfpqGHz) |
| R2 | `jx78htvtc0yx5ewffpyy1r8v9n8n13yh` | 20:46:03 | incomplete | true | Presente | [pi_3Us7HCJBJn0M0Ut70zQkuw1z](https://dashboard.stripe.com/acct_1UbL94JBJn0M0Ut7/test/payments/pi_3Us7HCJBJn0M0Ut70zQkuw1z) |
| R3 | `jx757pf0ac739en66rrbq496fs8n1qb3` | 20:46:59 | email | true | Presente | [pi_3Us7I4JBJn0M0Ut70mwt2jX5](https://dashboard.stripe.com/acct_1UbL94JBJn0M0Ut7/test/payments/pi_3Us7I4JBJn0M0Ut70mwt2jX5) |
| R4 | `jx7dc8mj3shhs51e0yxsytqkcx8n157y` | 20:48:01 | decline_reported | true | Presente | [pi_3Us7IwJBJn0M0Ut707fFDqT0](https://dashboard.stripe.com/acct_1UbL94JBJn0M0Ut7/test/payments/pi_3Us7IwJBJn0M0Ut707fFDqT0) |
| R5 | `jx72wphe3wvr2mcbqwj7577m958n07by` | 20:52:41 | decline_reported | true | Presente | [pi_3Us7KNJBJn0M0Ut70Oykic2o](https://dashboard.stripe.com/acct_1UbL94JBJn0M0Ut7/test/payments/pi_3Us7KNJBJn0M0Ut70Oykic2o) |

### Hallazgo visual sin bloqueo

Después de un rechazo por fondos insuficientes, al reemplazar el número por uno válido y salir del campo, se esperaba que desapareciera el aviso correspondiente a la tarjeta anterior. El error del campo desapareció, pero el aviso general siguió en pantalla hasta volver a enviar el formulario. En R5 también persistió el mensaje de autenticación fallida al sustituir la tarjeta. En ambos casos se pudo pagar. Los IDs y las horas de los cobros están en R2–R5.

En R4 Stripe registró el rechazo a las 20:47:34 y el éxito a las 20:48:01. En R5 las tres confirmaciones fueron a las 20:49:03, 20:49:19 y 20:52:40. La segunda abrió el desafío 3DS, que se hizo fallar a propósito. La última completó el pago.

## Verificación local posterior

Esta revisión usó Stripe simulado. No suma cobros a la corrida original.

- **R2–R5.** Se corrigió el aviso persistente en el checkout, `/oferta` y la post-compra. Las pruebas cubren rechazo, autenticación fallida, cambio de medio y conservación del error de conexión. En navegador se comprobó que el aviso desaparece al editar y que el campo conserva el foco, en escritorio y a 375 px.
- **C4.** Una vuelta por email con un intento nuevo conserva el descuento de la ruleta, abre el formulario común sin la tarjeta anterior y deja de ofrecer el adicional una vez pagado.
- **C6.** Se simularon respuestas tardías durante la preparación, la autorización, la confirmación y la consulta del resultado. La ruleta queda bloqueada también en otra pestaña mientras el banco verifica el pago.
- **C7 y C8.** Sin la variable de activación se mantiene el checkout habitual. Si falta la clave o Stripe devuelve datos insuficientes o contradictorios sobre el titular, la limpieza conserva el registro y programa un reintento.

## Preferencia de guardado en desarrollo

**30 de diciembre de 2026 · La biblia del split · Stripe sandbox**. Pasaron los cinco casos. Ventas de Ateneo mostró **7 pagos por MXN 2.802** entre tres compras a precio completo, dos con descuento y dos adicionales. Los importes coincidieron con los mostrados al pagar y no aparecieron duplicados. Esta corrida se contabiliza por separado de la anterior en USD.

**Cambio respecto de B4.** Enter desde el email usa la elección vigente. Si el comprador nunca la toca, el guardado está activo. Tanto el checkout principal como el de `/oferta` arrancaron así. Se comprobó en la misma pestaña abriendo directamente `/oferta` tras desactivar el guardado en el principal.

Cada alias corresponde a `dev+v3qa-<alias>@aibaze.agency`. Las horas de confirmación del panel se convirtieron de Bangkok (UTC+7) a UTC. Los intentos corresponden al pago principal.

| Alias | Acción y resultado observado | Principal en MXN · UTC | Intentos | Adicional en MXN · UTC |
|---|---|---|---:|---|
| `enter-on` | Desactivar y volver a activar. Enter desde el email ofreció Visa 4242. Se confirmó la compra rápida del adicional. | 278 · 13:48:48 | 1 | 776 · 13:49:27 |
| `click-off` | Se apagó el guardado manualmente con «No recordarme» antes del primer intento. Se mantuvo apagado tras el email inválido y el rechazo por fondos insuficientes. Se cambió la tarjeta, se pagó con «Accede ahora» y se reingresó la tarjeta para el adicional. | 278 · 13:50:10 | 2 | 776 · 13:52:11 |
| `oferta-on` | Pago con botón al 25 % de descuento y 3D Secure aprobado. Se ofreció Visa 3155. Al recargar la post-compra desapareció el pago rápido. | 208 · 13:54:02 | 1 | — |
| `oferta-off` | Rechazo con guardado activo. Enter en «No recordarme», cambio de tarjeta y Enter en el email. El adicional pidió todos los datos de tarjeta. Se cerró sin pagar. | 208 · 13:54:57 | 2 | — |
| `implicit` | Enter en el email sin tocar la preferencia. Se ofreció la compra rápida con Visa 4242. | 278 · 13:56:25 | 1 | — |

- **Control de guardado.** Clic, Enter y espacio sobre la opción cambiaron la elección sin enviar el formulario. Con los campos vacíos no se disparó la validación. Con los datos completos tampoco se inició un pago. La opción se bloqueó durante la confirmación y el desafío 3D Secure, y volvió a estar disponible tras un rechazo.
- **Control adicional sin cobro (`keep-on`).** A 375 px se dejó el guardado encendido de inicio a fin en el checkout principal. Tras el error de email con doble arroba y luego del rechazo por fondos insuficientes en la misma sesión, la pantalla siguió mostrando «Stripe te recordará para que pagues más rápido» y «No recordarme».
- **Reintentos.** En `click-off` hubo tres envíos del formulario. El email inválido se frenó antes del primer intento de pago. En `click-off` y `oferta-off`, el aviso de fondos insuficientes se vio brevemente al cambiar el número y desapareció antes de volver a pagar. No se reprodujo la persistencia hasta el siguiente envío descrita en R2–R3.
- **Alcance.** Se usó el navegador integrado a 375 y 1280 px, con tarjeta en español y precios en MXN. Se verificaron la interfaz y las ventas del panel de desarrollo. La aparición de la tarjeta acredita que se ofreció la compra rápida. En esta corrida no se inspeccionaron las filas de consentimiento en Convex ni la desvinculación en Stripe. Quedaron fuera las billeteras, los dispositivos físicos y el envío de emails, desactivado en desarrollo.

## Lista para producción

- [ ] Si usás una clave restringida, verificá lectura y escritura de Payment Methods con la clave de producción. Comprobá que el flujo permite guardar, consultar y desvincular la tarjeta. Si querés recibir avisos de fallas de limpieza, configurá `DISCORD_ALERT_BOT_URL`.
- [ ] Con `POST_PURCHASE_ONE_CLICK=true`, probá en iPhone con Safari la compra principal y el adicional a precio completo. En Android con Chrome, entrá por `/oferta` y pagá el adicional con el descuento de la ruleta. Compará los importes con Stripe y verificá la entrega. Si usás anuncios de Instagram o Facebook, repetí desde el navegador de la app.
- [ ] Tocá «No recordarme» en otra compra. Verificá que solo cambie la opción a «Recordarme». Pagá desde el botón principal o con Enter desde el email y comprobá que el adicional pida la tarjeta de nuevo.
- [ ] Con la ayuda de pago habilitada, iniciá el pago del adicional con descuento y dejalo vencer. A los 40 minutos desde el inicio, revisá el correo real y abrí el enlace en otro dispositivo. Verificá el descuento, el formulario sin la tarjeta anterior y la entrega al completar el pago.
- [ ] Pasados 30 minutos desde la compra principal, comprobá que no se puede iniciar otro pago rápido. Cuando terminen las sesiones ya abiertas, verificá en Stripe que se haya desvinculado la tarjeta.
