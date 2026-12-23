# QA del checkout después de publicar

**Pendiente.** Ejecutar la comparación pública cuando el responsable confirme que publicó la nueva versión. Conservar la [tabla de partida y el plan](https://chatgpt.com/space/page_e381815e72e48191b94b404ed8375474). Adjuntar una copia de esta hoja por entorno y tamaño, con fecha, versión, país, moneda, navegador, dispositivo y capturas sin datos personales.

## Preparación de la publicación

- [ ] Revisar el checkout publicado y el borrador de cada oferta por separado. Confirmar colores, enlaces legales, marca y descriptor real del cargo solo en el correo de entrega. Verificar que no figure en el pie del checkout. Si falta la verificación del descriptor, dejarlo vacío. Probar con una oferta antigua, otra nueva y un mercado secundario. Desplegar primero el servidor compatible con ambos clientes.
- [ ] Inventariar por mercado el HTML de las landings, los quizzes, las preguntas frecuentes, sellos, imágenes, términos, política de devolución y mensajes programados. Registrar URL, idioma, plazo anterior, reemplazo, responsable y publicación. Revisar en especial los **30 días de VRF**. Usar el equivalente local de «Garantía de devolución de por vida. Para solicitarla, contacta a soporte con el email de compra». Publicar cada contenido independiente sin sobrescribir borradores ni reenviar correos anteriores.
- [ ] Probar soporte con pedidos ficticios reciente y de más de 30 días. Confirmar titularidad, pedido, moneda, importe y devoluciones previas. Aplicar la misma garantía sin fecha límite. Tramitar el reintegro al medio original. Si el procesador lo impide, derivar a un responsable para validar una vía alternativa con el titular, registrar la referencia y conciliar el resultado antes de cerrar el caso. Evitar duplicados. Verificar la revocación del acceso alojado tras la devolución total confirmada. Una solicitud sola no revoca el acceso.

## Comparación pública

Abrir [Ateneo VRF](https://ateneolearning.store/l/maestria-del-vrf-2027/checkout), [Domina Claude](https://inteligencia-artificial-claude.impultienda.ar/checkout?bumps=0) y [The Weekend Fabricator](https://the-weekend-fabricator.impultienda.ar/checkout) en sesiones limpias bajo las mismas condiciones. Mantener `?bumps=0`. No enviar formularios ni iniciar cobros. Relevar otra vez ambas referencias, sin copiar sus resultados anteriores.

1. Empezar en **390 × 844**, repetir en **360 × 740** y **1366 × 768**. Revisar también desbordes en 320 px. Usar el mismo navegador con zoom al 100 %. Capturar apertura sin scroll, página completa y zona del botón en los tres sitios. En Ateneo añadir el resumen cerrado y abierto, la selección parcial y completa, el reloj en cero y un error de prueba. Medir en px desde el inicio del documento los bordes superior e inferior del email, del primer control de pago utilizable y del botón. Las posiciones superiores previas de Ateneo en 390 × 844 eran 853, 1135 y 1862 px, respectivamente.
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
| Contador de urgencia | Sí | — | — | — | Junto a Pago seguro, de 14:59 a 00:00 | Pendiente | — |
| Order bumps | 3 | — | — | — | 3 opcionales en VRF, en tarjetas como Fabricator | Pendiente | — |
| Agregar todos los extras juntos | No | — | — | — | Un toque, solo porcentaje de ahorro si corresponde, sin precios ni descuento adicional | Pendiente | — |
| Botón orientado al beneficio | Solo importe | — | — | — | Accede ahora y candado abierto, sin precio. Pagar para medios diferidos | Pendiente | — |
| Pasos separados en tarjetas | No | — | — | — | Contacto y pago numerados, extras separados | Pendiente | — |

## Flujos funcionales en entorno de prueba

- [ ] Repetir con cero, uno y varios extras. En el ejemplo de España comprobar 13 € → 19 € al sumar el extra de 6 € → 36 € al completar los tres → 27 € al quitar el de 9 €. Verificar referencias por línea, total del resumen, cobro y entrega. Confirmar que el botón sigue sin mostrar importes. Repetir con MXN y JPY. Probar cambios rápidos, dos selecciones del mismo precio, un producto retirado y pérdida de conexión.
- [ ] Pasar de 00:01 a 00:00 con extras y durante un pago. Confirmar que el reloj se detiene sin afectar carrito, precio, selección ni sesión. Volver de otra pestaña, recargar y comprobar por separado una sesión de Stripe vencida y una promoción finalizada.
- [ ] Entrar desde quiz, enlace directo y recuperación. Comprobar email sin nombre, conservación del contacto conocido, carrito actualizado, intentos antiguos y reintentos. Verificar tarjeta de prueba, rechazo, autenticación adicional, redirección, confirmación diferida, retorno, postcompra y webhook repetido. Una entrega por pago confirmado y ninguna por pago pendiente.
- [ ] Registrar por mercado y dispositivo si aparecen Apple Pay, Google Pay, PayPal y métodos locales elegibles. Verificar importe, orden, alternativa operativa y ausencia de controles duplicados. Registrar los casos que no pudieron probarse.

- [ ] Pulsar «Volver a la oferta» en móvil y escritorio. Con el popup activo, verificar «Espera un segundo», volver al pago sin perder los extras y comprobar que se puede salir a la landing o al quiz. Con el popup apagado el enlace vuelve directamente.

## Cierre y seguimiento

Informar cuántos de los 12 criterios se verificaron, diferencias intencionales y pendientes. Corregir y repetir los casos fallidos. Vigilar errores de carga y confirmación, rechazos y entregas. Ante un cobro incorrecto o una entrega duplicada, detener la salida y volver a la versión compatible preservando pedidos y garantía.

Por país, campaña y dispositivo, comparar períodos equivalentes con la misma atribución. Medir compras principales pagadas por persona única en checkout, ticket medio con extras y postcompra, ingresos brutos por persona y devoluciones. Separar abandonos de rechazos e ingresos brutos de netos. Las referencias declaradas son 13 %, USD 18 y USD 2,34 brutos por persona. La comparativa visual por sí sola no mide el cambio de conversión.
