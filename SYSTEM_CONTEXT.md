# Offer Creator: ofertas, tiendas, landings y quiz

Documento de referencia de la implementación local. Escrito el 16 de noviembre de 2026; el modelo se actualizó a ofertas y mercados (v2) el 13 de diciembre de 2026. No implica un despliegue en producción.

## Explicado simple

La **oferta** es la caja que contiene qué vendemos: los productos, la landing, el quiz y los textos del checkout. Cada **tienda** es esa oferta en un mercado, que es un idioma, con su dirección y sus precios (en USD; a quien visita desde otro país se le muestran y se le cobran en su moneda). Las **landings** son las puertas de entrada a esa caja. El **checkout** es la caja registradora compartida.

1. Se crea la oferta con su primer mercado. El idioma de ese mercado queda como el original de la oferta.
2. En la oferta se cargan los productos con su lugar (principal, bonos, extras y post-compra) y sus archivos de entrega por idioma. En la tienda se cargan sus precios.
3. Se prepara una landing clásica, un quiz o ambas experiencias, en el idioma original.
4. Cada landing se guarda y publica por separado, para todas las tiendas de la oferta.
5. Para vender en otro idioma se abre otro mercado: el contenido se traduce solo y se cargan los precios y los archivos de ese idioma.
6. El visitante entra directamente a la oferta o responde el quiz y ve su resultado.
7. Ambos caminos llegan al mismo checkout, con los precios de esa tienda calculados en el servidor.
8. El webhook de pago confirma la compra; después se habilitan entrega y post-compra.

```mermaid
flowchart LR
  O[Oferta: productos y contenido] --> T[Tienda: idioma, moneda y precios]
  T --> C[Landing clásica]
  T --> Q[Quiz configurable]
  Q --> R[Resultado y oferta]
  C --> P[Checkout compartido]
  R --> P
  P --> W[Webhook confirma pago]
  W --> E[Entrega y post-compra]
```

## Rutas y publicación

| Ruta pública | Contenido |
| --- | --- |
| `/` | Landing publicada: la clásica o, si está publicada en el idioma de la tienda, la custom |
| `/quiz` | Portada y recorrido del quiz |
| `/quiz/resultado` | Resultado de la sesión del visitante |
| `/checkout` | Checkout compartido; admite acceso directo |

Las mismas rutas funcionan con el prefijo `/l/:subdomain`. Las rutas anteriores del editor clásico siguen disponibles. La dirección pública pertenece a la tienda y se comparte entre ambas landings.

Una oferta tiene una landing de cada tipo, `classic` y `quiz`, que muestran todas sus tiendas, y una `custom` (HTML subido por el agente o pegado) por idioma. Publicar únicamente el quiz habilita el checkout. Despublicar un tipo no despublica el otro. Despublicar el quiz bloquea nuevas sesiones y la continuación pública, conservando publicaciones históricas, respuestas y compras.

El contenido se escribe en el idioma original de la oferta y se guarda desde una tienda en ese idioma (`sourceStore` en `convex/lib/landing_records.ts` rechaza las demás). Una tienda en otro idioma muestra la misma landing y el mismo quiz con cada texto reemplazado por su traducción (tabla `translations`): pantallas, opciones, reglas e IDs salen siempre del original. Los textos fijos del quiz y los textos por defecto siguen el idioma de la tienda. Lo que todavía no tiene traducción se muestra en el idioma original.

## Configuración del quiz simplificada

En **Tienda → Landings** hay tarjetas para Clásica, Custom y Quiz con estado, enlace, editor, vista previa, publicación y despublicación. Los editores de la clásica y del quiz abren en el mercado del idioma original; en los demás, la pantalla lleva al original, a Idiomas y a la vista previa traducida.

El editor del quiz tiene tres apartados:

- **Contenido:** lista de pantallas cerradas. Abrir una permite editar título, explicación, opciones e imagen. Las flechas reordenan; también se puede agregar, duplicar y eliminar. El resultado y la oferta final están al final de la lista.
- **Diseño:** marca, logo y colores; dirección y enlaces legales dentro de opciones adicionales.
- **Avanzado:** cálculos, condiciones y perfiles. Las opciones detalladas de cada pantalla permanecen dentro de un desplegable.

Los botones principales son **Guardar borrador**, **Probar quiz** y **Publicar quiz**. No es necesario configurar fórmulas para tener un quiz funcional.

### Generar con IA

Al abrir el editor, el asistente de IA aparece abierto como primer paso. Los controles de edición y publicación se muestran al elegir **Editar a mano** o después de aplicar una propuesta. Usa el mismo servicio de IA del servidor que la landing clásica:

1. Público: para quién es el quiz.
2. Objetivo: qué queremos descubrir del visitante.
3. Cantidad de preguntas (5, 7 o 12) y tono.

El servidor agrega nombre y descripción del producto principal. Devuelve una propuesta con portada, preguntas, intermedios, captura de contacto y resultado. Se puede recorrer la propuesta antes de pulsar **Usar y guardar borrador**.

La propuesta reemplaza el recorrido del borrador: elimina reglas, cálculos y perfiles anteriores que dependían de sus preguntas. Conserva identidad, configuración de contacto y bloques comerciales compatibles. El aviso se muestra antes de generar y aplicar. La versión publicada se conserva hasta publicar nuevamente.

La acción de IA no guarda ni publica por sí sola. Su salida pasa por la validación del motor. Una respuesta inválida o un fallo del proveedor mantiene el borrador anterior. Usa la API de Claude: requiere `ANTHROPIC_API_KEY`; `ANTHROPIC_MODEL` es opcional (predeterminado `claude-sonnet-5-5`, en `convex/lib/claude.ts`). Sin credenciales, el formulario manual sigue funcionando.

El asistente también genera imágenes de portada, preguntas/intermedios y resultado. No genera testimonios, estadísticas, fórmulas de salud ni modificaciones de precios. La IA redacta una presentación de los productos existentes; no crea un producto personalizado.

## Pantallas y reglas

El motor admite portada, selección simple y múltiple, texto, número, medidas con unidades, fecha, explicación con medios, contacto, resumen y transición. Las opciones pueden tener imagen, icono, descripción y puntuación. Hay avance automático configurable, selección exclusiva, mínimos y máximos.

Los resultados admiten texto, imagen, video, respuestas, indicadores, escala, comparación, gráficos de líneas/barras y bloques comerciales (beneficios, oferta, testimonios, preguntas frecuentes, garantía y promoción). Los gráficos incluyen una tabla accesible. Las imágenes y videos se configuran por URL.

Cada pantalla, opción, cálculo, resultado y bloque tiene un ID estable. Las condiciones usan todas/cualquiera y comparaciones de igualdad, diferencia, selección, rango o respuesta presente. Las reglas se evalúan en orden. Los saltos solo van hacia adelante; sin coincidencia continúa la siguiente pantalla aplicable. Los resultados requieren exactamente un perfil predeterminado.

Atrás recorre el historial visitado. Al retroceder se descartan conservadoramente las respuestas posteriores y se recalculan ruta, indicadores y resultado al avanzar. Las pantallas explicativas no cuentan como preguntas en el progreso.

Las fórmulas son árboles de expresiones, no JavaScript. El evaluador compartido admite constantes, referencias, condiciones, suma, resta, multiplicación, división, potencias, mínimo, máximo, redondeo y diferencia de fechas. Rechaza referencias inválidas y dependencias circulares. Datos faltantes, división por cero y resultados no finitos producen `null`, presentado como **Sin resultado**, sin sustituirlos por cero.

Los textos pueden insertar `{{answer:ID}}`, `{{score:ID}}`, `{{calc:ID}}` y campos de contacto mediante el selector. El resultado nunca modifica productos, precios ni condiciones de cobro.

## Datos, sesiones y permisos

| Registro | Responsabilidad |
| --- | --- |
| `offers` | Productos con su lugar, descuentos, pixel, idioma original y presentación compartida borrador/publicada |
| `stores` | Mercado de la oferta: idioma, moneda, dirección, estado y precios |
| `landings` | Una por oferta/tipo (la custom, una por idioma), borrador y referencia de publicación |
| `translations` | Textos y medios de la oferta en cada otro idioma, buscados por el hash del original |
| `quizPublications` | Copia inmutable del quiz publicado, por oferta |
| `quizSessions` | Tienda y publicación usadas, respuestas, historial, cálculos, contacto, consentimiento y eventos |
| `orders` | Tienda y oferta, importes, estado, origen y vinculación opcional de sesión |
| `pageViews` | Visitas por tienda con origen clásica/quiz/custom/directo |

El navegador guarda solamente el token opaco de recuperación del quiz en `sessionStorage`, separado por tienda. Las respuestas están en Convex. El servidor almacena el hash SHA-256 del token y lo verifica en cada lectura/escritura pública. Un ID de sesión no autoriza acceso. Una sesión permanece ligada a su publicación aunque se publique una edición nueva.

Cada avance se guarda antes de navegar. Revisión y comando identifican la operación para evitar duplicados. Si falla el guardado, el formulario conserva lo escrito para reintentar. Recargar la pestaña permite recuperar el avance; cerrar la pestaña pierde su token de recuperación.

Las nuevas sesiones tienen un límite de ráfaga por tienda/IP representada mediante un hash con secreto. Usa `ANALYTICS_IP_SECRET` o `BETTER_AUTH_SECRET`. Sin IP/secreto disponible, las solicitudes comparten el grupo sin IP; la recuperación de un token existente no consume una nueva sesión.

La captura de nombre/email puede ser opcional, requerida o desactivada. El consentimiento de marketing es independiente y no está preseleccionado. Se guarda decisión, fecha, texto y publicación. Esta entrega no envía emails automáticamente.

**Contactos y respuestas** muestra cuántas sesiones iniciaron el quiz, llegaron a la página final y pasaron al checkout. El embudo reúne todas las publicaciones de la tienda. Para las sesiones anteriores al registro de vistas del resultado, identifica las llegadas estimadas por finalización. El desglose cuenta una vez cada pantalla completada por sesión de la última publicación, en el orden del quiz. También permite listar sesiones paginadas, consultar respuestas, cálculos, perfil y compras vinculadas. Eliminar un registro borra respuestas/contacto y desvincula la sesión de sus órdenes; las órdenes mantienen su historial financiero y origen. No hay purga automática. Las consultas administrativas y operaciones de edición requieren `requireAdmin`.

## Checkout, promociones y atribución

La presentación compartida vive en `purchaseDraft` y `purchasePublished` de la oferta. El panel de checkout permite editarla, desde el mercado del idioma original, sin depender de una clásica publicada. Las lecturas aceptan el contenido clásico anterior como alternativa durante la transición. El editor clásico sincroniza los campos compartidos siguiendo su flujo de borrador/publicación.

Productos, bonos, extras, descuentos y post-compra se configuran en la oferta; sus precios, en cada tienda. El inicio del checkout acepta origen y token opcionales, y valida en servidor que una sesión quiz esté completa, pertenezca a la tienda y siga habilitada. La post-compra hereda la atribución de la orden principal. “Volver a la oferta” regresa al recorrido correspondiente.

El embudo distingue inicios, avances por pantalla, finalizaciones, contactos, llegada al checkout y compras principales pagadas. Los hitos históricos sobreviven a Atrás; un reintento no suma otro evento. Las métricas administrativas se agregan en páginas y se actualizan al entrar o pulsar **Actualizar medición**; el historial antiguo usa la atribución disponible, sin inventar sesiones retrospectivas.

Respuestas, contactos del quiz y valores calculados no viajan en URLs, eventos de Meta Pixel ni metadatos de Stripe. La excepción es el email de recuperación de «Checkouts fallidos»: al enviarse automáticamente, las respuestas del quiz en texto (sin el email de la persona) van a la API de Claude para escribir el mensaje (`convex/lib/recovery_profile.ts`, `convex/lib/recovery_ai.ts`). El checkout mantiene su tratamiento previo del email de compra. Los eventos de visita derivados del token usan un hash independiente, no el token de recuperación.

## Compatibilidad y migración

La migración `landings:migrate` de la primera entrega ya no existe. La v2 (ofertas y mercados) no migra datos: el esquema nuevo no valida contra los documentos anteriores, así que los datos de producción se vacían antes de desplegarla, con un respaldo previo (`npx convex export`). Ver «Publicación» en `README.md`.

Las operaciones de landing que no especifican `type` siguen resolviendo la clásica. Guardar y publicar aceptan `classic` o `quiz`; leer y despublicar aceptan además `custom`. La publicación y la despublicación de cada tipo son independientes. Las sesiones publicadas se conservan como historial inmutable y no se migran a versiones nuevas.

## Mapa de implementación

- `shared/quiz.js`: tipos, plantilla, reglas, fórmulas, validación y navegación común.
- `convex/offers.ts`, `convex/products.ts`, `convex/stores.ts`: la oferta, sus productos y sus mercados; `convex/lib/sale.ts` arma lo que una tienda vende hoy.
- `convex/translations.ts`, `convex/lib/localize.ts`, `shared/localize.js`: traducción de la oferta y su aplicación al leer.
- `convex/quizzes.ts`: sesiones, acceso por token, contactos y embudo.
- `convex/quiz_wizard.ts`: generación estructurada mediante IA.
- `convex/lib/quiz_records.ts`: guardado/publicación del quiz.
- `convex/lib/landing_records.ts`: qué landing de la oferta muestra cada tienda y sus textos de compra.
- `convex/landings.ts`: operaciones de landing.
- `src/panel/QuizEditor.jsx`, `QuizWizard.jsx`: editor simple y asistente.
- `src/storefront/Quiz.jsx`: reproductor público, resultados y prueba local.
- `src/storefront/quiz-session.js`: acceso al token de pestaña.
- `test/quiz.test.js`: motor, publicaciones, seguridad, IA y atribución comercial.

## Verificación local y límites

`pnpm test`: 131 pruebas correctas. `pnpm build`: correcto, con advertencia de bundle principal mayor de 500 kB. El editor y el reproductor se cargan en fragmentos separados.

Se verificaron con pruebas automatizadas las reglas, fórmulas, datos faltantes, navegación, recuperación, publicaciones independientes, aislamiento de tokens, permisos, consentimiento, borrado, compatibilidad, precios compartidos, extras, downsell, post-compra, entrega y atribución. La IA se probó con respuestas simuladas válidas, inválidas y errores de proveedor; no se realizó una generación real contra OpenAI. Stripe y webhooks se verificaron en el entorno de pruebas, sin cobrar.

La revisión visual local usó datos de ejemplo y callbacks simulados para guardar/generar: escritorio y móvil, editor simple, asistente, selección múltiple exclusiva, unidades, campos opcionales y resumen calculado. La vista previa usa el motor en memoria y no crea sesiones, contactos, órdenes ni eventos reales.

Suscripciones, un checkout nuevo y creación de productos personalizados quedan fuera de este cambio. El despliegue y la comprobación con servicios reales quedan separados de esta entrega local.


## Imágenes del quiz con IA (16/11/2026)

Al pulsar **Generar quiz**, la generación de textos prepara escenas específicas y una dirección visual común. El panel genera después las imágenes de portada, preguntas/intermedios y resultado, de a dos, muestra progreso y miniaturas y permite probar el recorrido con las imágenes. Conserva las imágenes ya configuradas en la portada y los bloques de imagen del resultado. No genera imágenes para cada opción de respuesta, contacto ni pantalla de carga.

Cada imagen se solicita desde `convex/quiz_images.ts` a la Images API de OpenAI y se guarda como JPEG en Convex Storage (máximo 5 MB); el quiz conserva la URL HTTPS estable y texto alternativo. Reutiliza `OPENAI_API_KEY`; `OPENAI_IMAGE_MODEL` permite cambiar el modelo, cuyo predeterminado es `gpt-image-2.6-flare`. La clave necesita acceso al modelo de imágenes. Las llamadas usan calidad medium, 1536×1024 y compresión JPEG 85. Referencia del contrato: https://developers.openai.com/api/reference/resources/images/methods/generate.

La generación no guarda ni publica el quiz. Las imágenes terminadas permanecen en la propuesta si alguna falla. **Reintentar imágenes pendientes** solicita únicamente las faltantes y no regenera los textos. Se puede guardar el borrador parcial; el reintento del asistente está disponible mientras su propuesta siga abierta. Recargar antes de guardar pierde esa propuesta. Los archivos generados se almacenan antes de aplicar; descartar la propuesta no elimina automáticamente esos archivos, igual que ocurre con imágenes subidas.

La acción de imágenes comprueba administrador y tienda antes de llamar al proveedor, limita el prompt y el tiempo de espera, valida el formato recibido y no expone mensajes internos del proveedor. No toma respuestas ni contactos de visitantes. No reemplaza las portadas de productos ni cambia precios, reglas o publicación. Frontend y backend deben desplegarse juntos. No necesita migración de documentos.

## Quiz tipo funnel (16/11/2026)

- `shared/quiz.js`: `feedbackFor(step, value)` evalúa el feedback por opción (`option.feedback`) o por rangos (`step.feedbackRanges`, en unidad base y con límites abiertos). Agrega el tipo `loading` (`durationMs`, `items`), `imageLayout` y `layout`, y los bloques `planSummary`, `goals`, `features`, `rating` y `beforeAfter`, todos validados en el servidor. `personalize()` omite las variables vacías en los textos públicos. `createQuizTemplate()` crea el funnel nuevo; `createAdvancedQuizTemplate()` conserva el ejemplo con fórmulas que usan las pruebas del motor. Volver atrás salta los `loading`.
- Player: `src/storefront/Quiz.jsx` (estructura), `QuizStep.jsx` (pantallas) y `QuizResult.jsx` (página final y bloques heredados). La animación de entrada del contenedor usa solo opacidad: un `transform` dejaría el botón fijo atrapado dentro de la columna.
- Editor: `src/panel/QuizBuilder.jsx` (recorrido, edición de cada pantalla y vista previa) y `src/panel/QuizAdvanced.jsx` (reglas, fórmulas y bloques heredados, que antes estaban en `QuizEditor.jsx`).
- `quizzes:imageUploadUrl` / `quizzes:imageUrl` (admin): el segundo devuelve `{url}` o `{error}`. Una imagen inválida se borra sin lanzar error, porque lanzarlo revertiría el borrado dentro de la transacción.
- Checkout: `CheckoutPayment` acepta `initialBuyer`, que se usa con `origin: 'quiz'`.
- Página final: bloques `nowAfter` (`now`/`after` con `label`, `imageUrl`, `icon`; `metrics` 0–5), `gauge` (`stepId`, `ranges`; `gaugeFor()` usa el número o la posición 1…n de la opción) y `stats` (`display`: `none` | `slider` | `icons`; `statPercent()`). Además, `features.mockups[]` (hasta 2), `rating.laurels` y `*texto*` como resaltado en los títulos. `finalPageBlocks()` arma el orden por defecto.
- IA: `quiz_wizard` pide `finalPage` en el schema y `finalBlocks()` lo convierte, validando índices y límites. Las imágenes anidadas salen como `imageScene`, que `withImagePlan` transforma en `imagePrompt` con el estilo común. `quizImages()` también encuentra `now`, `after` y `mockups`. Si la respuesta de la IA no trae `finalPage`, se mantiene el comportamiento anterior.

## Landing clásica según la plantilla (16/11/2026)

- `src/templates/ClassicLanding.jsx` + `classic.css`: la landing completa, con clases `cl-` propias. `classic-landing.css` solo cubre gracias, post-compra y diálogos de oferta.
- `rich()` convierte `*texto*` y `**texto**` en resaltado y negrita; `plainText()` los quita.
- El combo vive en `content.combo` y usa `offer.upsells`. `onCta(selected)` recibe los extras elegidos y el checkout los preselecciona desde `location.state.selected`.
- `src/panel/ImageField.jsx`: campo de foto con subida (`useImageUpload`, mutaciones `quizzes:imageUploadUrl` / `quizzes:imageUrl`), compartido por el quiz y la clásica.
- El editor clásico es un formulario por sección en el orden de la landing; los campos nuevos están en `convex/schema.ts` y `cleanContent`.
