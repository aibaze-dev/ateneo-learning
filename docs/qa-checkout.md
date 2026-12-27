# QA del checkout después de publicar

**Pendiente.** Ejecutar la comparación pública cuando el responsable confirme que publicó la nueva versión. Contrastar con el [plan del checkout V2](https://chatgpt.com/space/page_7f6f8f009cec819186c4dc921c6a785d). Adjuntar una copia de esta hoja por entorno y tamaño, con fecha, versión, país, moneda, navegador, dispositivo y capturas sin datos personales.

## Preparación de la publicación

- [ ] Revisar el checkout publicado y el borrador de cada oferta por separado. Confirmar colores, enlaces legales, marca y descriptor real del cargo solo en el correo de entrega. Verificar que el pie del checkout muestre «© 2027 Ateneo Learning» y las tres políticas, sin descriptor ni enlace a soporte. Si falta la verificación del descriptor, dejarlo vacío. Probar con una oferta antigua, otra nueva y un mercado secundario. Desplegar primero el servidor compatible con ambos clientes.
- [ ] Inventariar por mercado el HTML de las landings, los quizzes, las preguntas frecuentes, sellos, imágenes, términos, política de devolución y mensajes programados. Registrar URL, idioma, plazo anterior, reemplazo, responsable y publicación. Revisar en especial los **30 días de VRF**. Usar el equivalente local de «Garantía de devolución de por vida. Para solicitarla, contacta a soporte con el email de compra». Publicar cada contenido independiente sin sobrescribir borradores ni reenviar correos anteriores.
- [ ] Probar soporte con pedidos ficticios reciente y de más de 30 días. Confirmar titularidad, pedido, moneda, importe y devoluciones previas. Aplicar la misma garantía sin fecha límite. Tramitar el reintegro al medio original. Si el procesador lo impide, derivar a un responsable para validar una vía alternativa con el titular, registrar la referencia y conciliar el resultado antes de cerrar el caso. Evitar duplicados. Verificar que los accesos ya concedidos sigan disponibles tras la devolución total confirmada.

## Comparación pública

Abrir [Ateneo VRF](https://ateneolearning.store/l/maestria-del-vrf-2027/checkout), [Domina Claude](https://inteligencia-artificial-claude.impultienda.ar/checkout?bumps=0) y [The Weekend Fabricator](https://the-weekend-fabricator.impultienda.ar/checkout) en sesiones limpias bajo las mismas condiciones. Mantener `?bumps=0`. No enviar formularios ni iniciar cobros. Relevar otra vez ambas referencias, sin copiar sus resultados anteriores.

1. Empezar en **390 × 844**, repetir en **375 × 812** y **1366 × 768**. Usar el mismo navegador con zoom al 100 %. Capturar apertura sin scroll, página completa y zona del botón en los tres sitios. En Ateneo añadir el resumen cerrado y abierto, la selección parcial y completa, los relojes antes y después de llegar a cero y un error de prueba. Medir en px desde el inicio del documento los bordes superior e inferior del email, del primer control de pago utilizable y del botón. Las posiciones superiores previas de Ateneo en 390 × 844 eran 853, 1135 y 1862 px, respectivamente.
2. Esperar a que cargue el proveedor. Un título, un marco vacío o un indicador de carga no cuentan como método utilizable. Verificar teclado, orden de foco, contraste, zoom, textos largos, movimiento reducido y ausencia de avisos que tapen campos o botones.
3. Medir varias veces el tiempo hasta que se puedan usar el email y Stripe, desde la landing y por enlace directo. Separar carga, error y abandono. Verificar que agregar extras no duplique eventos de inicio ni de compra.
4. Completar cada fila con valores observados, enlace a captura y estado «Cumple», «No cumple» o «No verificable». Reintentar las referencias que no carguen y separar las limitaciones de terceros de los errores de Ateneo.

| Característica | Ateneo antes | Ateneo después | Domina Claude | Fabricator | Objetivo en Ateneo | Estado | Evidencia |
|---|---|---|---|---|---|---|---|
| Email visible sin scroll | No | — | — | — | Campo completo y enfocable | Pendiente | — |
| Medio de pago en primera pantalla | No | — | — | — | Una opción utilizable | Pendiente | — |
| Tarjeta superior del producto | No | — | — | — | Portada, título, precio y moneda | Pendiente | — |
| Bonos desplegados arriba | 3 | — | — | — | Ninguno en móvil, detalle desplegable y lateral en escritorio | Pendiente | — |
| Campos personales | 2 | — | — | — | Solo email, separar requisitos del proveedor | Pendiente | — |
| Garantía visible | No | — | — | — | Devolución de por vida arriba y ayuda al cierre | Pendiente | — |
| Personas comprando | Arriba | — | — | — | 6 fijo debajo del botón («6 personas están comprando ahora» en el idioma del mercado) | Pendiente | — |
| Contador de urgencia | Sí | — | — | — | Misma cuenta de 14:59 en Pago seguro y extras. Ambos relojes se ocultan al llegar a cero | Pendiente | — |
| Order bumps | 3 | — | — | — | 3 opcionales en VRF, en tarjetas como Fabricator | Pendiente | — |
| Agregar todos los extras juntos | No | — | — | — | Cantidad y ahorro real, sin precios ni descuento adicional. Desaparece al completar la selección y vuelve al quitar un extra | Pendiente | — |
| Botón orientado al beneficio | Solo importe | — | — | — | Accede ahora y candado cerrado, sin precio. Pagar para medios diferidos | Pendiente | — |
| Pasos separados en tarjetas | No | — | — | — | Contacto y pago numerados, extras separados | Pendiente | — |
| Pago exprés | — | — | — | — | Antes del email, solo métodos disponibles y sin huecos si faltan | Pendiente | — |
| Sellos de confianza | — | — | — | — | Cuatro, incluido «Datos protegidos» | Pendiente | — |
| Pie | — | — | — | — | Soporte activo y tres textos legales. Solo enlazar las URL existentes | Pendiente | — |

## Flujos funcionales en entorno de prueba

- [ ] Repetir con cero, uno y varios extras. En el ejemplo de España comprobar 13 € → 19 € al sumar el extra de 6 € → 36 € al completar los tres → 27 € al quitar el de 9 €. Verificar referencias por línea, total del resumen, cobro y entrega. Confirmar que el botón sigue sin mostrar importes. Repetir con MXN y JPY. Probar cambios rápidos, dos selecciones del mismo precio, un producto retirado y pérdida de conexión.
- [ ] Pasar de 00:01 a 00:00 con extras y durante un pago. Confirmar que desaparecen ambos relojes sin afectar carrito, precio, selección ni sesión. Volver de otra pestaña, recargar y comprobar por separado una sesión de Stripe vencida y una promoción finalizada.
- [ ] Entrar desde quiz, enlace directo y recuperación. Comprobar email sin nombre, conservación del contacto conocido, carrito actualizado, intentos antiguos y reintentos. Verificar tarjeta de prueba, rechazo, autenticación adicional, redirección, confirmación diferida, retorno, postcompra y webhook repetido. Una entrega por pago confirmado y ninguna por pago pendiente.
- [ ] Revisar en Stripe los métodos activos y los dominios registrados en pruebas y producción. En DEV usar la URL del checkout publicado, fuera de la vista previa. Con Link y Google Pay disponibles, comprobar que a 390 × 844 se vean ambos en dos filas sobre el email sin tocar «Ver más» y a 1366 × 768 en una fila. Comprobar que la tarjeta siga disponible si el pago exprés no carga.
- [ ] En DEV probar pago exprés sin completar el campo de email y luego con un email distinto al de la billetera. El correo de entrega debe ser el de la billetera en el primer caso y el escrito en el segundo. Verificar el destinatario en el pedido, la entrega y la poscompra. Si falta un email válido, pedirlo antes de cobrar.
- [ ] Verificar que el aviso de spam y promociones muestre el remitente del email recibido, incluido el nombre y la dirección. Contrastar el destino en la bandeja con el de la orden. El estado enviado por sí solo acredita la aceptación del proveedor.
- [ ] Repetir después de agregar todos los extras y quitar uno. Al volver arriba, comprobar que la billetera solo permita pagar el total actualizado. Cancelar y reintentar sin duplicar pagos. Comprobar con tarjeta en España y Latinoamérica que Stripe siga solicitando los datos de facturación requeridos.
- [ ] Registrar por mercado y dispositivo si aparecen Link, Apple Pay, Google Pay, PayPal y métodos locales elegibles. Verificar importe, orden, alternativa operativa y ausencia de controles duplicados. Registrar los casos que no pudieron probarse.

- [ ] Pulsar «Volver a la oferta» en móvil y escritorio. Con el popup activo, verificar «Espera un segundo», volver al pago sin perder los extras y comprobar que se puede salir a la landing o al quiz. Con el popup apagado el enlace vuelve directamente.

## Cierre y seguimiento

Informar cuántos de los 15 criterios se verificaron, diferencias intencionales y pendientes. Corregir y repetir los casos fallidos. Vigilar errores de carga y confirmación, rechazos y entregas. Ante un cobro incorrecto o una entrega duplicada, detener la salida y volver a la versión compatible preservando pedidos y garantía.

Por país, campaña y dispositivo, comparar períodos equivalentes con la misma atribución. Medir compras principales pagadas por persona única en checkout, ticket medio con extras y postcompra, ingresos brutos por persona y devoluciones. Separar abandonos de rechazos e ingresos brutos de netos. Las referencias declaradas son 13 %, USD 18 y USD 2,34 brutos por persona. La comparativa visual por sí sola no mide el cambio de conversión.

## Alertas, disputas y soporte en Viper

Ejecutar después de publicar en DEV con Stripe en modo de prueba y una dirección controlada. Distinguir los resultados reales del sandbox de las simulaciones locales con `pnpm exec vitest run test/disputes.test.js test/contact-requests.test.js test/support-chat.test.js`.

- [ ] Confirmar eventos completos de Radar, creación, actualización y cierre de disputas y reembolsos en el destino de Viper. Verificar permisos de la clave y la firma. Usar un pago emitido por el checkout de DEV, con su propio pedido y PaymentIntent.
- [ ] Revisar el indicador neutro de Radar y los casos resueltos. Comprobar que una consulta cerrada conserve el importe efectivamente devuelto. Comparar una disputa aceptada por Ateneo con una pérdida sin constancia de aceptación. Solo la primera debe atribuir el cierre a Ateneo.
- [ ] Verificar que Radar, activo o inactivo, solo muestre el aviso y su enlace al pedido. Comprobar que no haya reembolso, marca de fraude, cambio de saldo ni consumo de cupo.
- [ ] Probar una consulta `warning_needs_response` antes de la confirmación de pago. Confirmar que se identifique como consulta bancaria y se devuelva una sola vez el saldo tras verificar el pago. Sin confirmación, debe quedar para revisión sin mover dinero.
- [ ] Confirmar aceptación de una disputa formal y devolución de una consulta sin tope de importe. Cubrir importes superiores a USD 50 y falta del equivalente en USD con pruebas en memoria. Mantener en Viper los precios publicados.
- [ ] Probar eventos repetidos y simultáneos con dos plazas ocupadas. Confirmar la pausa al completar tres, el bloqueo del cuarto, la aceptación de una disputa formal durante la pausa y la persistencia al pasar 24 horas. Reactivar como administrador y verificar que los retenidos sigan pendientes.
- [ ] Simular respuesta perdida, reintegro pendiente y luego cancelado, disputa simultánea, pago ajeno, firma errónea y eventos desordenados. Verificar saldo y ausencia de movimientos duplicados.
- [ ] Conciliar reintegros manuales y automáticos, parciales y totales, disputa perdida y rectificada. Verificar principal y poscompra por separado en ingresos, accesos web, soporte y apps. Ninguna entrega nueva para un cobro retenido. Verificar campanita, plazo y enlaces a pedidos en móvil y escritorio.
- [ ] Enviar tres mensajes en un hilo, cerrar y reabrir. Verificar un solo acuse de chat y un email localizado, sin cerrar la consulta. Comprobar un segundo acuse al crear otra consulta y la posibilidad de responder si falla Resend.
- [ ] En un teléfono real y dentro del navegador de Instagram o Facebook, abrir una consulta y tocar «Guardar el enlace»: comprobar el menú de compartir o la copia, y que el enlace abra la conversación en otro navegador sin dejar la clave en la dirección. Responder desde el panel con la pestaña del comprador en segundo plano: verificar el contador en el título y la marca «Respuesta nueva» al volver, y que no reaparezca en la visita siguiente.
