# Contexto del producto y decisiones

Este documento reúne para qué es el producto y las decisiones acordadas con el dueño que siguen vigentes. No describe la implementación: el modelo de datos es `convex/schema.ts` y el funcionamiento está en `README.md`. No implica que los flujos descritos se hayan probado con servicios reales ni desplegado.

## Objetivo

Un sistema propio para vender ebooks (y apps) con campañas de anuncios: una página de entrada, un checkout con extras y ofertas adicionales, y la entrega después del pago. La referencia conceptual es Impultienda (`impultienda.ar`), según la descripción del dueño; no se busca replicar su SaaS para terceros.

## Para quién es

Uso personal del dueño. Todos los cobros van a una única cuenta de Stripe. No hay onboarding de vendedores, cuentas de cobro independientes, comisiones de plataforma ni Stripe Connect.

Los compradores no tienen cuenta: se representan con los datos de su compra.

## Decisiones vigentes

### Oferta y mercados

- **La oferta se arma una sola vez; cada mercado la vende en un idioma.** La oferta es lo que se vende: un producto principal con sus bonos, sus extras y su producto de post-compra, los descuentos, los Meta Pixel y el checkout. Un mercado es esa oferta en un idioma, con su dirección, su estado y sus precios. Motivo: vender lo mismo en varios idiomas sin duplicar productos ni contenido.
- **Un mercado es solo un idioma.** Una oferta tiene un mercado por idioma y el idioma no se cambia; para vender en otro se abre otro mercado. La moneda no forma parte del mercado.
- **No es una tienda general.** Una oferta tiene un único producto principal, no un catálogo de principales independientes.

### Productos

- **Cada producto pertenece a una sola oferta**; no hay catálogo compartido entre ofertas.
- **Una sola tabla con un lugar por producto** (principal, bono, extra previo al pago, post-compra). No crear tablas separadas por lugar.
- **Dos tipos**: `e-book` (entrega documentos o enlaces) y `app` (una web-app alojada afuera, que entrega un link y decide quién entra consultando si ese email compró la oferta).
- **Portada, nombre y descripción por idioma.** El producto se carga una sola vez, pero cada mercado muestra los de su idioma. Los textos se traducen solos; la portada la sube el vendedor y, si falta, se usa la del idioma original.
- **Los productos se pueden cargar con un prompt.** El agente que tiene los archivos de la oferta sube cada PDF con su imagen (el mockup). En el idioma original crea todos los productos; en otro idioma les agrega su archivo, su imagen y sus textos a los que ya existen, sin crear ninguno. Tiene que dar lo mismo que cargarlos a mano: misma subida, mismos límites, mismo guardado y la misma receta para alivianar las imágenes. Sin precios y sin enlaces. Nunca duplica ni pisa lo que ya está. Motivo: cargar una oferta producto por producto, y otra vez por cada idioma, es lento.
- **Un solo botón para importar.** El vendedor elige el idioma y la carpeta de la oferta en el proyecto del agente, que la oferta recuerda; el idioma decide si es la primera carga o un idioma nuevo. Motivo: con dos botones se podía elegir el equivocado.
- **La importación no tiene borrador.** Los productos se crean directo y se corrigen en su ficha. A cambio, el archivo que un producto deja de usar se borra del storage al guardar, salvo que alguien más pueda necesitarlo (otro producto, una landing, una oferta con órdenes).
- **Los precios son del mercado, no del producto.** La misma oferta puede costar distinto en cada mercado, y cambiar un precio no duplica el producto. Un bono no se cobra: solo tiene un valor informativo.

### Checkout

- **El checkout es de la oferta**: uno solo para todos los mercados, editado y publicado una vez.
- **Diseño común para ofertas nuevas y anteriores.** El checkout adapta cada versión por separado al leerla. Muestra la tarjeta de producto, el resumen plegado en móvil, el contacto con solo email y el pago en tarjetas numeradas. El comprador puede agregar los extras juntos al precio individual. Después puede quitarlos uno a uno. El botón conjunto reaparece si falta alguno. El vendedor conserva colores, opciones compatibles, beneficios, video, marca, enlaces y nombre del cargo. Los mensajes fijos siguen el idioma del mercado. El pie del checkout usa el copyright de Ateneo Learning y los tres textos legales. El enlace a soporte queda en la entrega y sus correos.
- **Devolución del dinero de por vida.** Soporte recibe solicitudes de compras anteriores y futuras por igual. La actualización no inicia reintegros ni cambia pedidos históricos.
- **Los colores del checkout se definen en el checkout.** Ni el quiz ni la landing custom lo pintan. Hay un color principal y cinco categorías opcionales (botón de compra, franja y encabezados, acentos, fondos, secciones oscuras); la que queda en automático sale del principal. El texto y los colores de estado (verde de incluido, rojo de aviso) no se configuran: el texto se calcula para leerse sobre lo que el vendedor elija, y el fondo de página solo admite tonos claros. Un checkout que solo tiene color principal se ve igual que antes de las categorías. Al editar un color, la vista previa muestra y resalta lo que pinta, y también hay vista previa del email de entrega.
- **Borrador y publicación separados**, para que una edición no altere de inmediato una campaña activa. Vale también para el quiz y la landing custom.
- **La ficha de IA se prepara en segundo plano.** El panel avisa el resultado de la última publicación de cada landing custom. Si falla, se puede reintentar sobre la versión publicada y los emails siguen usando los datos del producto.

### Entrada a la compra

- **Quiz y landing custom son del mercado.** Cada mercado tiene su quiz y su landing custom, los edita y los publica por separado.
- **El quiz de un mercado nuevo nace como copia traducida del quiz del mercado original** y después es independiente.
- **La landing custom es HTML del vendedor**, armado afuera y subido tal cual. No se traduce ni se edita visualmente en el panel. No hay editor visual libre de páginas.
- **La landing custom se muestra antes que la app.** Quien llega de un anuncio espera la oferta, no la aplicación: un script chico la pone en pantalla apenas están su HTML, las cotizaciones y el país, y la app la toma cuando termina de cargar. La app sigue siendo la que cuenta la visita, dispara el Pixel y abre el checkout, así que quien se va antes de que cargue no queda registrado. Los precios se deciden una sola vez y la landing nunca se recarga por eso. Motivo: en tráfico frío de celular cada segundo hasta ver la oferta cuesta conversión.
- **Una sola dirección por mercado**, que muestra la landing custom publicada, si no el quiz publicado, si no el checkout cuando el vendedor lo abrió solo. Motivo: el link de los anuncios no cambia al pasar de una entrada a otra.
- **La dirección es de la tienda** y se define al abrir el mercado o en su configuración. Guardar un quiz o una landing no la cambia.
- **Dirección pública por subdominio**, con la ruta `/l/<subdominio>` operativa sin DNS adicional. Guardar un subdominio no configura DNS, certificados ni routing: esa parte se valida aparte.

### Idiomas y monedas

- **Traducción del navegador.** El quiz, el checkout, las ofertas y la post-compra piden conservar los textos de Ateneo en el idioma del mercado para evitar que la traducción automática interfiera con la compra. La landing sigue siendo traducible.
- **Todo texto que lee el comprador existe en todos los idiomas de tienda** y se muestra en el idioma del mercado. Una tienda, un idioma.
- **Lo que escribe el vendedor en la oferta se traduce** al abrir un mercado en otro idioma y al publicar cambios; las correcciones a mano no se pisan.
- **Los precios se cargan siempre en USD.** A quien visita desde otro país se le muestra y se le cobra en su moneda, con un precio convertido por el sistema: redondeado para abajo, sin decimales y sin recargo. Adaptive Pricing de Stripe se probó y se descartó.

### Stripe y cobro

- **Prevención de contracargos.** Radar solo avisa en la campanita. Las consultas bancarias que requieren respuesta activan la devolución del saldo del cobro verificado sin tope de importe ni marca de fraude. Si el pago aún figura pendiente, Ateneo vuelve a verificarlo antes de actuar. Tras tres reintegros automáticos por consultas en 24 horas móviles por entorno, la pausa se mantiene hasta la reactivación manual por el administrador. El cupo se conserva.
- **Disputas y accesos.** Las disputas formales elegibles se aceptan sin tope de importe, independientemente de la pausa. Las pérdidas y devoluciones reducen los ingresos una vez. Las devoluciones manuales por garantía también conservan los accesos ya concedidos. Las compras retenidas siguen sin acceso.
- **Soporte.** Al abrir una conversación se acusa recibo una sola vez por chat y email en el idioma del mercado. Se promete una respuesta en menos de 24 horas. La consulta sigue pendiente hasta la intervención del equipo. Para no depender solo del email, el chat le dice al comprador que la conversación queda guardada y le deja guardar su enlace privado; el aviso de respuesta nueva vive en su navegador. No hay notificaciones push ni recuperación escribiendo el email, y el email de acuse no lleva el enlace porque esa dirección no está verificada.

- **Precios dinámicos**: no depender de `priceId` preconfigurados. El backend toma los precios de Convex y calcula el total según el principal y los extras elegidos.
- **El navegador dice qué quiere comprar; no decide el importe ni confirma el pago.**
- **Se guarda una copia de los importes y la moneda al crear la compra.** Una edición posterior no cambia una compra iniciada ni histórica.
- **Los pagos se confirman por eventos verificados de Stripe**, con control de duplicados. La pantalla de éxito no basta para habilitar la entrega.
- **Checkout dentro del sitio**, con el formulario de pago de Stripe. Los datos de tarjeta nunca pasan por la app. Todos los checkouts se alinean con el principal: la oferta de salida, el reintento de un pago y la poscompra ofrecen lo mismo que él. Cada uno muestra el pago exprés arriba del formulario según disponibilidad, pide solo el email y abre el formulario de pago en Tarjeta, con las billeteras detrás como respaldo y sin PayPal. Un cambio en el checkout principal se lleva también a los demás. Las dos primeras billeteras se ven sin desplegar un menú, una debajo de otra en móvil y juntas en escritorio. La entrega usa el correo escrito o, si se dejó vacío, el de la billetera. El campo de email queda siempre visible donde se pide contacto. La poscompra no lo pide: hereda el correo de la compra principal y lo mantiene aunque Stripe devuelva otra dirección. La ayuda de entrega indica el remitente de los correos de compra configurado en el servidor.

### Post-compra y descuentos

- **Downsell del producto principal.** Las ofertas nuevas arrancan con el descuento activo al 25 %. Se puede modificar o desactivar por oferta. Las ofertas existentes conservan su configuración y la post-compra se configura aparte.
- **Recordar la tarjeta es una preferencia del checkout (30/12/2026).** Cada sesión elegible del checkout principal y de `/oferta` empieza con el guardado activado. «No recordarme» y «Recordarme» solo cambian la elección para evitar cobros accidentales. La elección se conserva al reintentar en esa sesión. El botón de pago y Enter desde el email la respetan por igual.
- **Post-compra con Stripe Checkout.** El adicional tiene su propia orden y sesión. Un rechazo, abandono o fallo conserva la compra inicial. Con el interruptor global `POST_PURCHASE_ONE_CLICK` prendido se puede reutilizar la tarjeta de la visita original al aceptar explícitamente la oferta o el descuento de la ruleta. Hay 30 minutos desde el pago principal para iniciar la sesión rápida. Una sesión ya iniciada puede terminar dentro del plazo de Stripe. El regreso por email usa el formulario habitual. Stripe validó la implementación (diciembre de 2026). El código no distingue entornos: desarrollo y producción corren lo mismo y cada uno prende la función con su variable.
- **La post-compra es la página, no solo un modal.** Después de pagar, `/post-purchase` vende el producto de post-compra y los entregables van al costado. Sin oferta, la página es solo la de los entregables. Motivo: casi todos cierran el primer modal.
- **Al rechazarla aparece una ruleta con el descuento** (downsell post-compra). Está en la página y no en el modal, para que no se pierda al cerrarlo: después de girar queda detenida en el premio. Por decisión del dueño cae siempre en el mismo premio. Es el número más alto de la rueda y ningún texto dice que el resultado sea al azar.
- **El descuento ganado queda en la compra**, no en el navegador: vale al recargar y desde otro dispositivo.
- **Descuento del producto principal.** Al intentar salir del checkout o volver desde una promoción se ofrece el principal con sus bonos, sin extras. `/oferta` es pública mientras la promoción esté activa. Una segunda propuesta solo aparece si mejora el importe local. Para conservar ese nivel al volver hay que haber abierto el pago.

### Recuperación de ventas

- **Verificación de carritos.** Solo en producción y con créditos gratuitos de Emailit. Las secuencias iniciadas con la integración activa verifican la dirección antes del primer envío elegible, incluida la ayuda de pago. Se comparte el resultado concluyente durante 30 días. Solo se omite la secuencia por una casilla inexistente o deshabilitada confirmada. Ante dudas o fallos siguen las reglas habituales. Las secuencias anteriores, las bajas, los bloqueos de Resend y los demás flujos conservan su comportamiento.

- **Bloqueos de Resend.** Un rebote permanente, una queja de spam o un bloqueo de Resend detiene los emails promocionales de esa dirección en todos los mercados mientras dure el bloqueo. Un rebote temporal no detiene la secuencia. La baja voluntaria se conserva por separado. Ateneo sigue intentando enviar las entregas y las respuestas de soporte.

- **Remitentes por finalidad.** Los carritos y las ofertas de post-compra comparten un remitente comercial. Las entregas y las respuestas de soporte comparten otro. Ambos son comunes a todos los mercados.
- **Carritos.** Hasta cinco emails desde el inicio del pago, a los 40 minutos, 6, 24 y 72 horas y 7 días. Si el pago principal se rechaza, sugerir otra tarjeta u otro medio de pago en pantalla y reemplazar el primer email por una ayuda sin descuento a los 10 minutos del rechazo confirmado, siempre que siga sin pagar. Para los demás carritos esperar el vencimiento. Una secuencia por persona y oferta cada 14 días. Si se confirma tarde, evitar varios mensajes juntos.
- **Retomar la compra.** Recuperar el contacto y los extras disponibles incluso desde otro dispositivo. Permitir revisar y editar el pedido antes del pago con precios vigentes. Los dos últimos mensajes anuncian el descuento inicial si está activo. Si termina después del envío, explicar el cambio y permitir seguir al checkout.
- **Post-compra.** Hasta cuatro emails desde el pago principal, a las 12, 24 y 48 horas y 5 días. Una secuencia por persona y oferta. El descuento final habilitado se desbloquea a las 48 horas aunque el envío falle. Un pago adicional vencido o fallido admite una ayuda por compra principal, a los 40 minutos desde el inicio de ese intento. Combinarla con un comercial próximo o diferirla para evitar dos mensajes seguidos. Ver la oferta o girar la ruleta por sí solos no activan la ayuda.
- **Preferencias y contenido.** La baja promocional es global. Las entregas y el soporte siguen activos. La IA puede personalizar los argumentos de ambas secuencias con el producto, la publicación vista, el quiz, el anuncio y el comportamiento de compra. El sistema determina las condiciones comerciales. Si falta información o falla la generación, usar el producto y los textos del idioma del mercado.
- **Pendientes por paso y persona.** Usar el calendario guardado de las secuencias iniciadas en el período. Contar envíos programados y en curso, con la fecha efectiva del próximo reintento. Una ayuda combinada con un email comercial ocupa un único envío. Si el contacto del quiz es distinto del destinatario, personalizar con el producto sin usar sus respuestas.
- **Resultados de recuperación.** Consultar cada flujo por mercado, por oferta o en todo Ateneo. Contar cada email una vez por etapa en el conjunto seleccionado y conservar el mercado de cada secuencia y pago. Un cobro puede atribuirse al último clic comercial válido o, en su ausencia, quedar asistido por el último envío aceptado en los siete días hasta el pago. El adicional se mide aparte. Conservar el anuncio original. Mostrar los ingresos netos en USD por fecha de pago y el detalle en moneda original. Calcular la conversión sobre los destinatarios de los envíos seleccionados, sin inventar eventos históricos.

### Órdenes y entrega

- **Los productos comprados se guardan dentro de la orden** (`orders.items`), sin tabla `orderItems`. Cada item conserva una copia de lo vendido; los bonos también quedan registrados. No reconstruir una compra histórica desde los precios actuales.
- **Cobros y entregas en una sola tabla** (`transactions`), presentada en el panel como «Cobros y entregas». No crear `payments` y `entitlements` por separado.
- **Entregables por idioma.** El comprador recibe los del idioma del mercado donde compró. Una app entrega el mismo link en todos.
- **Los links no van en las respuestas públicas.** Se muestran con el `session_id` de Stripe de la compra (el navegador recuerda el último, como atajo), solo mientras el servidor tiene el pago confirmado, y también por email si el envío está configurado. No hay biblioteca de comprador.
- Limitación conocida: una vez entregado un link externo, que se pueda compartir depende de los permisos del servicio de destino.

### Venta desde las apps

- **Cada app externa vive en un subdominio y es el producto principal de su oferta.** Quien ya la compró puede comprar desde adentro de la app otros productos de esa misma oferta, de a uno y en distintos momentos. Una app no vende productos de otra oferta.
- **Las secciones premium son productos de tipo app**, cada una con su propio link; los descargables son e-books. No hay tipos ni lugares nuevos. La app sabe qué producto es cada sección y controla el acceso a su contenido; Ateneo no conoce la estructura de la app ni guarda su estado.
- **Sin interruptor por producto.** Desde la app se vende lo que el mercado del comprador ya vende aparte: los extras con precio y la post-compra habilitada, al precio que ese comprador tiene desbloqueado. Bonos y principal no se venden. Motivo: una sola fuente de lo que se vende.
- **El pago es una página completa de Ateneo con vuelta automática a la app**, no un modal ni un script que la app carga. Motivo: en el dominio de Ateneo las billeteras y la verificación del banco funcionan como en el checkout, sin registrar un dominio por app. Un modal se puede montar más adelante sobre la misma página.
- **Una sola clave para todas las apps**: la del deployment (`ORDER_LOOKUP_API_KEY`), que sirve para consultar accesos y para pedir un pago en cualquier oferta. No hay clave por oferta. Lo que habilita la venta desde una app es esa clave y que el principal de la oferta sea una app con su link. Motivo: un único dueño y una única cuenta; una clave por oferta era complejidad sin uso.
- **Se paga con tarjeta o Link.** Solo medios que confirman al instante; Stripe decide si muestra Link.
- **Ateneo es la fuente de verdad de los accesos.** La app le pregunta qué productos tiene cada comprador y ningún aviso de vuelta del pago concede acceso. Entrar a la app exige el producto principal: un adicional solo no alcanza.
- **La identidad es el email de compra.** Sin cuentas de comprador ni autenticación nueva.
- **La compra original es la principal pagada más reciente.** De ella salen el mercado, el idioma, la moneda y los descuentos desbloqueados. Con la principal reembolsada entera o perdida en una disputa no se puede comprar desde la app, aunque se conserve el acceso.
- **Se cobra en la moneda de la compra original, sin caer a USD.** Si ese día no se puede cobrar en esa moneda, no se vende.
- **Cuenta como ingreso de post-compra, no como post-compra aceptada.** La tasa de aceptación mide solo la oferta de la página de compra. Comprar desde la app el producto de post-compra sí hace que se deje de ofrecer.
- **Sin Meta Pixel, emails de abandono, ruleta ni tarjeta guardada.** La compra principal sigue midiendo como siempre. La entrega es la de cualquier compra: al email de la compra original y en el idioma de su mercado.
- **La vuelta es siempre al link del producto principal.** La app nunca le pasa a Ateneo una dirección de vuelta, y el navegador no decide el importe, el email ni el producto.

### Panel y acceso

- **Avisos pendientes.** La campanita incluye todas las alertas y disputas de Stripe, el estado del límite preventivo, los errores de recuperación y los análisis fallidos. El número sigue contando solo soporte abierto. Radar y los casos resueltos usan un indicador neutro. Una disputa perdida solo se presenta como aceptada por Ateneo si Stripe confirmó el cierre solicitado por Ateneo. Los análisis exitosos se ven en el editor.
- **Gastos por mercado.** En Analíticas generales se pueden editar juntos los totales históricos en USD de los mercados de una oferta. Se guardan en una única operación y son los mismos que se consultan y editan desde cada mercado.
- **Gasto importado de Meta.** El gasto se importa de Meta por campaña y por hora, y reemplaza de una a la carga manual: un mercado con campañas importadas usa ese gasto en todos sus balances, sin paso de validación. Lo cargado a mano solo cuenta en un mercado sin campañas importadas. Las ventas se cuentan siempre hasta el momento y el gasto es el de la última importación, que corre cada 30 minutos: entre una y otra el balance puede verse algo mejor de lo real. Motivo: ver una venta en el acto vale más que un ROAS exacto al minuto, y esperar a que Meta cierre cada hora atrasaba las ventas hasta 90 minutos. Las ventanas de horas empiezan en una hora de reloj, porque Meta entrega el gasto por hora. Si la importación lleva más de dos horas sin salir bien, o todavía no llegó al inicio del período, el balance queda pendiente en vez de mostrar un número.
- **Mercado de cada campaña.** Una campaña pertenece a un solo mercado y lo elige el vendedor a mano; nada se asigna ni se mueve solo. Motivo: confiar en las analíticas vale más que ahorrarse un clic por campaña, y el cruce automático por ID y por nombre dependía de casos borde. Una campaña sin mercado no es de ninguno: su gasto cuenta en Todo Ateneo y ningún mercado la avisa. Motivo: un aviso que no se puede resolver queda para siempre y deja de leerse.
- **Mercado sin campaña.** El vendedor puede marcar «Sin campaña» un mercado que no tiene campañas de Meta: su gasto cuenta como cero en todos los balances, también sobre lo cargado a mano, hasta que le quite la marca o le agregue una campaña. Motivo: un mercado que no hace publicidad dejaba el gasto pendiente y volvía incompleto el balance de su oferta y el de Todo Ateneo. Se marca a mano porque sin campañas no se puede saber si no gasta o si falta elegirlas.
- **Campañas que no aplican.** El vendedor puede marcar una campaña importada como «No aplica»: no cuenta en ningún balance, tampoco en Todo Ateneo, hasta que la vuelva a contar. Motivo: las cuentas publicitarias traen campañas viejas que no corresponden a lo que se mide hoy. Se marca en lugar de borrarla porque la importación la volvería a traer.
- **Cuidar la app de Meta de un bloqueo es prioridad sobre tener el gasto al minuto.** La importación corre cada 30 minutos, pregunta de a una consulta, termina la pasada ante el primer rechazo, deja de preguntar cuando el cupo que informa Meta llega a la mitad y espera cada vez más si los rechazos se repiten. La carga inicial es lenta a propósito. Motivo: Meta bloqueó la app con muy pocas consultas, y sin la app no hay gasto importado.
- **Cuentas publicitarias.** Las cuentas que ve el token gastan solo en Ateneo, solo en Meta y en USD. Una cuenta en otra moneda se ignora. El gasto de las campañas sin mercado cuenta en el total de Ateneo.
- **Acceso por lista de emails** (`ADMIN_EMAILS`). No hay tabla de usuarios ni roles; el registro está cerrado. Registrarse nunca otorga administración.
- **Sin matriz de permisos, equipos ni organizaciones.** Simplificar permisos no significa exponer funciones administrativas: toda función privada valida el acceso en el servidor.
- **Rentabilidad de Ateneo y por oferta.** Analíticas generales abre con el balance histórico en USD por oferta y mercado. La pestaña «Todo Ateneo» comparte esa vista y compara ofertas. El total global se calcula con los importes y recuentos de todos los mercados. El embudo y el desglose de extras y postcompras se calculan al abrir el detalle del mercado, la oferta o todo Ateneo. Ateneo, oferta, mercado y campaña comparten el ROAS sobre ingresos originales en USD netos de devoluciones y gasto al cambio actual. El gasto nuevo y todos los importes de Analíticas se expresan en USD. Los gastos antiguos en otras monedas conservan su valor original al editar clics o impresiones. El cálculo usa solo lecturas, con la misma regla en todos los entornos. Los datos faltantes dejan el balance incompleto. Solo se muestra un subtotal parcial si hay algún pago con importe conocido. Las visitas sin identificador afectan únicamente a los indicadores que usan la etapa incompleta. El balance se puede reducir a hoy o a ayer. En un día cuenta solo el gasto importado de Meta de ese día, deja pendiente al mercado que no tiene campañas y no muestra la meta de facturación. Motivo: la meta y el gasto cargado a mano son del historial completo y no tienen fecha.
- **Las métricas del panel son personas únicas**, no visitas ni sesiones.

### Señales del checkout

La barra muestra 6 personas comprando ahora debajo del botón. Los avisos de ejemplo son opcionales y empiezan apagados. El reloj de Pago seguro y el de los extras comparten la misma cuenta desde 14:59 y se ocultan juntos al llegar a cero. Estas señales no alimentan analíticas, cambian precios ni afectan la sesión de pago.

### Seguimiento

- **Dispositivo de compra.** Las visitas y pedidos nuevos guardan categorías opcionales de sistema, navegador y dispositivo. Cada persona estimada se agrupa por su primera visita en el mercado y período. El porcentaje de ventas usa pedidos principales pagados e incluye los de plataforma desconocida. Las postcompras cuentan por separado en pagos e ingresos.
- **Actividad de pago.** El panel distingue las validaciones normales al pulsar Pagar, las solicitudes de confirmación y los rechazos verificados por Stripe. Conserva los reintentos por pedido, separados del estado del cobro.
- **Errores del comprador.** Sentry cubre el recorrido público, incluida la landing personalizada dentro de su iframe. Se conservan el tipo, el mensaje de error, las trazas de JavaScript y React y la secuencia de acciones técnicas. Para contar visitas afectadas se usa el ID aleatorio de presencia por pestaña y mercado. Los errores del pago se relacionan por pedido e intento de envío. Se filtran credenciales, correos y datos de tarjeta reconocibles y se evita capturar los campos del formulario. El monitoreo observa los errores sin modificar las interfaces nativas de Meta y su carga nunca debe recargar el checkout. Las incidencias se revisan directamente en Sentry.
- **Meta Pixel por oferta** mide las páginas, las ofertas vistas, la entrada al checkout, los datos de pago completos y cada pago confirmado. La compra principal y la post-compra cuentan por separado. El envío de compras por Conversions API es opcional por píxel y comparte el ID del navegador para evitar contar dos veces un mismo pago.
- **Atribución por parámetros UTM** guardada en visitas, sesiones de quiz y pedidos.

## Fuera del alcance

- SaaS para terceros, suscripciones de vendedores o comisiones de plataforma.
- Stripe Connect o distintas cuentas de Stripe por tienda.
- Roles y permisos avanzados, equipos u organizaciones.
- Editor visual libre de páginas.
- Biblioteca de comprador.
- Post-compra de un clic.
- Tablas independientes `orderItems`, `payments` o `entitlements`.

## Referencias

- Contexto funcional: conversación con el dueño y diagrama compartido el 2026-11-15.
- [Relaciones mediante IDs en Convex](https://docs.convex.dev/database/document-ids).
- [Creación de Checkout Sessions en Stripe](https://docs.stripe.com/api/checkout/sessions/create).
- [Webhooks de Stripe](https://docs.stripe.com/webhooks).
