# QA de recuperación de postcompra por email

Complementa las fases 0 y 4 del [plan de rediseño](./plan-ui-post-compra.md). La fase 0 comprueba qué pedido se abre. La fase 4 verifica el recorrido del comprador con la nueva interfaz.

## Botón de compra en un clic del modal

Se verificaron «Sí, comprar ahora» y «Comprar ahora con descuento» en los 42 catálogos. El botón referencia el total visible mediante `aria-describedby` y omite el importe y los datos de tarjeta en su texto. La página y la barra móvil conservan el botón con importe y tarjeta enmascarada, que puede seguir viéndose detrás del modal. La confirmación y la espera del banco mantienen sus mensajes.

Pasaron 1831 pruebas de 129 archivos y `pnpm build`. Se repitieron las 18 configuraciones del modal inicial en Chromium para los 42 idiomas y se inspeccionó el premio en móvil. Se usaron tarjetas y respuestas simuladas. La asociación accesible se verificó en el DOM.

## Verificación de la pasada comercial

En la [pasada de persuasión](./plan-persuasion-post-compra.md) pasaron 1830 pruebas de 129 archivos, `pnpm build` y `git diff --check`. El registro siguiente corresponde a la ejecución local, previa a publicación.

- **Idiomas.** Se verificaron los 42 catálogos originales, sus claves y marcadores. Se retiraron `post.introCta` y `wheel.pay` en los 42. El botón común y el ahorro reutilizan los textos de la etapa y `checkout.savings`. Se cotejaron con Git los textos del checkout, `/oferta`, las plantillas de recuperación y los valores de `wheel.spin` y `wheel.off` que usan los correos. La validación técnica no equivale a revisión editorial por hablantes nativos.
- **Chromium.** Se midieron 18 combinaciones del modal inicial y 6 de la página por idioma, 1008 en total. En el modal se comprobaron el ancho, los 160 px mínimos de contenido desplazable y la posición del rechazo desde 510 px de alto. En la página se comprobó el ancho de las acciones y la presencia del ahorro según la etapa. Se corrigió el recorte del rechazo a 320×510 sin tarjeta en georgiano, macedonio, armenio y ruso. Se revisaron además capturas en móvil y escritorio, textos largos, video, horizontal, teclado, foco y movimiento reducido.
- **Recorrido.** Se verificaron la invitación, el premio nuevo y el guardado, la oferta final, el giro en el modal de salida y la vuelta al premio en la página. En la recuperación simulada, las tres etapas conservaron el resumen compacto y se pudo reintentar con el teclado tras un error de apertura. En el editor se vieron tres beneficios en el modal y seis en la página. En `/oferta` se mantuvo el total de USD 18,90 hasta el formulario.
- **Alcance.** Se usaron datos locales y respuestas simuladas para tarjeta, cobros y correos. Esta pasada no repitió el pago con Stripe ni envió correos reales. Quedan pendientes el recorrido integrado en teléfonos físicos con correo real y la medición comercial.

## Verificación del rediseño · 30 de diciembre de 2026

**Resultado local.** Pasaron las 1822 pruebas de 129 archivos, la compilación con `pnpm build` y la verificación de cambios con `git diff --check`.

**Recuperación.** Los dos enlaces incompletos consultaban la sesión de la compra A antes del arreglo. Con la corrección, ambos omiten la consulta. Las pruebas permanentes también verifican que recargar B mantiene B y que una visita directa sigue recuperando A. Se probó el regreso con premio, el cambio a etapa final y la ausencia de consultas a la tarjeta desde un email.

**Chromium local.** Con datos de prueba se revisaron anchos de 320, 375 y 390 px, el salto de 509 a 510 px de alto, horizontal de 568×320 y escritorio. Se probaron textos largos, tarjeta enmascarada simulada, video horizontal y vertical, error de video, navegación por teclado y movimiento reducido. La ruleta mantuvo el foco al ganar. El nuevo total se resaltó al terminar un giro y se mostró sin animación al volver.

**Revisión de pantallas bajas.** Se midió el modal inicial en Chromium con los 42 idiomas y diez configuraciones por idioma. Se incluyeron 320×510, 320×560 y 320×561, importes en USD y COP y pago con y sin tarjeta recordada. En los 420 casos el botón de rechazo entró completo, hubo una sola etiqueta y el diálogo no desbordó horizontalmente. Al cambiar de altura se conserva el foco en el botón de pago.

**Recuperación lenta y ruleta de salida.** En Chromium con respuestas simuladas, las tres etapas mostraron el resumen desde la carga hasta el formulario. En la etapa final se forzó un error de apertura y se reintentó con el teclado. Al ganar en la ruleta de salida y cerrar, el foco volvió al premio de la página con el mismo importe, sin otro giro ni apertura del pago.

**Editor y compra principal.** Las vistas previas en español y portugués mostraron tres títulos en el modal y seis entradas en la página. Se comprobó el resumen al pasar al pago, el formulario principal y el paso de `/oferta` al formulario con el mismo precio de USD 18,90. El acceso del panel se cubrió con pruebas automatizadas.

**Stripe en modo de prueba.** Con `scripts/check-post-purchase-stripe.mjs` se comprobó el aislamiento de la sesión de recuperación y el cierre de la sesión anterior. Con `--browser`, un pago ficticio de USD 19 vinculó una tarjeta y el adicional de USD 7 usó esa misma tarjeta. En otra compra de USD 19 sin guardar quedaron cero tarjetas vinculadas. La prueba fue independiente de la tienda y no creó pedidos de Ateneo.

**Alcance.** Se comprobó que `POST_PURCHASE_ONE_CLICK` estaba en `true` en desarrollo, sin modificar variables. La prueba de la interfaz y la de Stripe se hicieron por separado. El rechazo, 3DS, los cambios de precio y el vencimiento se cubrieron con pruebas automatizadas. Queda pendiente repetir el recorrido integrado con el rediseño y el correo real.

## Antecedentes

Antes de implementar, la revisión registró 316 pruebas aprobadas en 15 archivos y reprodujo el fallo con dos enlaces incompletos. Una copia temporal con la corrección pasó 17 escenarios simulados.

El [QA de un clic](./qa-post-compra-un-clic.md) registró 31 cobros de prueba por USD 671,75. El envío de emails estaba desactivado y el regreso se simuló. Siguen pendientes la prueba con correo real en otro dispositivo, los teléfonos físicos y, si corresponde, los permisos de la clave restringida de producción.

## Fase 0 · Identidad del pedido

Preparar un navegador con una compra A recordada, del mismo mercado y con un pago adicional retomable. Usar un enlace de la compra B. Observar qué sesión recibe `getDelivery`, qué datos se muestran y si se abre un formulario. En `test/checkout-interaction.test.js` cubrir estos tres grupos montando `ThankYou`.

| Caso | Resultado esperado |
| --- | --- |
| `/post-purchase?from=email` y `/post-purchase?from=email&session_id=` sin sesión en el historial | «Compra no encontrada». No consultar A, mostrar sus datos, crearle un intento ni registrar su visita como regreso por email. Repetir sin compra recordada. |
| Enlace válido de B y recarga tras limpiar la URL | Mostrar B. Recuperar la sesión de esa entrada del historial aunque A siga guardada. |
| Visita directa a `/post-purchase` sin marca de email ni sesión propia | Conservar la recuperación local de A. Una visita directa por sí sola no activa la presentación de email ni abre automáticamente el pago de A. |

Reutilizar `test/email-return-visibility.test.js` y `test/email-returns.test.js` para los enlaces actuales con `?from=email#return=…&session_id=…`, los anteriores con `?session_id=…&from=email` y el fragmento incompleto. Mantener la limpieza de la URL antes de medir la visita. El identificador del envío nunca sustituye la sesión del pedido.

**Caso esperado al compartir.** Copiar la URL ya limpia con `?from=email` a otro dispositivo o pestaña sin el historial de esa entrada debe mostrar «Compra no encontrada». Para recuperar el pedido, abrir el enlace original del correo.

## Fase 4 · Qué debe ver el comprador

Con un enlace de postcompra válido, omitir la celebración y el modal comercial inicial. Consultar la etapa vigente aunque el correo sea anterior. Aplicar la primera fila que corresponda.

| Estado al abrir | Resultado esperado |
| --- | --- |
| Adicional ya comprado u oferta desactivada | Mostrar los accesos adquiridos, sin repetir la oferta. |
| Pago en verificación | Conservar el bloqueo de compra mientras se resuelve. |
| Intento retomable (`resumePayment`) | Al hacerse visible la página, abrir el formulario habitual con el mejor precio vigente. Conservar la etapa en el resumen, incluso si ya mejoró el descuento. |
| Etapa `final` | Mostrar **ÚLTIMA OPORTUNIDAD** y el precio final, incluso sin ruleta. No ofrecer otro giro. |
| Premio vigente (`downsell`) | Rueda detenida, **DESCUENTO DESBLOQUEADO** si la etiqueta está habilitada e importe ganado. Conservar el precio al recargar y en otro dispositivo. |
| Giro disponible | Mostrar la ruleta directamente. Al ganar, dejar que el comprador decida si abre el formulario. |
| Oferta sin giro | Mostrar producto, beneficios disponibles, precio vigente y botón para abrir el formulario. |

- Desde el email, nunca consultar ni ofrecer la tarjeta de la visita original, incluso en la misma pestaña dentro de los 30 minutos. Abrir el enlace o el formulario no confirma un pago. Ante un cambio de precio, pedir otra confirmación.
- Probar un correo antiguo abierto tras mejorar el descuento y una pestaña en segundo plano. Verificar que la medición de apertura espere a la visibilidad. La marca `fromEmail` por sí sola no acredita una venta atribuida. Comprobar las reglas de clic validado y envío aceptado de `convex/lib/email_origin.ts`.
- Reutilizar `test/recovery-journey.test.js`, `test/post-purchase-emails.test.js`, `test/post-purchase-return.test.js` y `test/post-purchase-one-click.test.js`. Añadir cobertura solo para comportamientos que falten.

**Regresión aparte del carrito principal.** Un correo de carrito abandonado recupera el contacto y los productos disponibles en `/checkout` o abre `/oferta` si la promoción sigue vigente. Si venció, vuelve al checkout según las reglas existentes. Ninguno de esos recorridos habilita el guardado para un clic.

## Prueba pendiente con correo real y otro dispositivo

- [ ] Usar un entorno con Stripe de prueba y envío de ayuda de pago habilitado para una cuenta de prueba. Registrar mercado, moneda, importe original, descuento y hora de inicio.
- [ ] Ganar el premio, iniciar el pago adicional y abandonarlo. Comprobar que el intento quede en un estado elegible para ayuda. Revisar el envío a partir de los 40 minutos del inicio, según el vencimiento y la programación del envío.
- [ ] Abrir el enlace original recibido en otro dispositivo sin datos de la primera visita. Verificar pedido, moneda, mejor precio vigente, formulario común sin tarjeta de Ateneo y acceso al producto principal.
- [ ] Completar el pago de prueba. Contrastar el importe mostrado con el cobrado. Reabrir el correo y confirmar la entrega de ambos productos sin otra oferta.
- [ ] Registrar fecha, dispositivo, navegador y resultado. Si el envío no se pudo comprobar, dejar la prueba pendiente. No guardar enlaces de recuperación, datos personales ni credenciales en el informe.
