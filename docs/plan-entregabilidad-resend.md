# Entregabilidad de Ateneo y Resend Forge

Queremos saber si los compradores reciben los accesos y las promociones en su bandeja de entrada. Mantenemos Resend. Google marca los ocho requisitos del dominio principal como conformes. Falta medir dónde llegan una entrega y un carrito en buzones de prueba.

## Alcance

- Proteger las entregas y el soporte mientras evaluamos carritos y ofertas de postcompra por separado.
- Distinguir tres resultados. Resend acepta el pedido de envío, el servidor de destino acepta el mensaje y el buzón lo clasifica. Solo una prueba en buzones permite observar la carpeta en esa muestra.
- Registrar acá la fecha, el subdominio, el período, la fuente y el resultado de cada revisión. Omitir datos de compradores, enlaces privados y credenciales.

## Punto de partida al 28 de diciembre de 2026

| Subdominio | Uso previsto | DNS de Resend | Google Postmaster | Forge según Resend |
| --- | --- | --- | --- | --- |
| `mail.ateneolearning.store` | Entregas y soporte | SPF y DKIM verificados | Verificado | Ready |
| `news.ateneolearning.store` | Carritos y postcompra | SPF y DKIM verificados | Verificado | Ready |

El dominio principal publica DMARC con `p=none`. Se verificaron ambos subdominios directamente en Postmaster. El CNAME de la raíz apunta a Convex y quedó intacto.

## Revisiones del 28 de diciembre de 2026

- [x] **Google Postmaster.** El dueño confirmó que `mail` y `news` siguen verificados y pasaron de «No hay suficientes datos» a «No hay problemas» en la lista de dominios.
- [x] **Cumplimiento de Gmail.** El informe compartido, actualizado el 27 de diciembre a las 7:00, marca ocho requisitos conformes para `ateneolearning.store`. Incluye SPF y DKIM, concordancia del remitente, DMARC, cifrado, spam marcado por usuarios, DNS, baja con un clic y respeto de las bajas. [Google agrupa el cumplimiento en el dominio principal](https://support.google.com/mail/answer/14668346?hl=es). El análisis de entregabilidad indica que faltan envíos a cuentas personales de Gmail. Quedan sin determinar la tasa exacta de quejas y la proporción de mensajes que llegan a la bandeja de entrada.
- [x] **Forge.** En ambos subdominios, Resend muestra `Ready` y el seguimiento de aperturas y clics está desactivado. Dejamos la configuración como está. [Resend evalúa la reputación](https://resend.com/features/forge) y hace la transición gradual a [Active](https://resend.com/changelog/activate-forge-api). Queda observar la fecha del cambio por dominio.
- [x] **Remitentes e [Insights](https://resend.com/changelog/deliverability-insights-ga).** Se revisaron tres mensajes con estado `Delivered`. La entrega en francés salió de `mail`. El carrito y la postcompra en inglés salieron de `news`. Los nueve controles de cada muestra figuran en «Doing great», sin advertencias. No hay motivos para cambiar esas plantillas basándonos en estos informes.
- [x] **[Métricas de Resend](https://resend.com/metrics?startDate=2026-11-29&endDate=2026-12-28).** Corte de 30 días del 29 de noviembre al 28 de diciembre de 2026, con el último día en curso. Se cuentan mensajes. Los subdominios se verificaron el 21 de diciembre y tienen menos historial que la raíz.

| Dominio | Envíos | Tasa de entrega | Rebotes | Transitorios | Permanentes |
| --- | ---: | ---: | ---: | ---: | ---: |
| `mail` | 88 | 100 % | 0 | 0 | 0 |
| `news` | 392 | 98,47 % | 6 (1,53 %) | 5 | 1 |
| Raíz | 190 | 98 % (redondeada) | 4 (2,11 %) | 3 | 1 |
| **Total** | **670** | **98,51 %** | **10 (1,49 %)** | **8** | **2** |

Los rebotes de la raíz se calcularon por diferencia. Resend registró 0 quejas en total. [Gmail no le comunica sus denuncias](https://resend.com/guides/email/deliverability/avoid-gmail-spam-folder). La tasa de entrega del panel [no identifica la carpeta de destino](https://resend.com/guides/email/deliverability/delivered-but-not-received).

Ateneo ya tiene reintentos, baja comercial con un clic y [medición propia de clics y ventas](../README.md#emails-recuperación-y-soporte). «Enviado» en Ateneo significa que Resend aceptó la solicitud.

## Próximas comprobaciones propuestas

- [ ] **Seguimiento en Gmail.** Mantener el ritmo normal de envíos. Revisar primero el panel Spam de `news`, que concentra los envíos comerciales. Registrar el período, las quejas, la autenticación y los errores de entrega por subdominio. Si faltan datos, volver a consultar el 30 de diciembre. [Google recomienda](https://support.google.com/mail/answer/81126?hl=en) mantener las quejas por debajo del 0,1 % y evitar llegar al 0,3 %.
- [ ] **Autenticación y rebotes.** Comprobar SPF, DKIM y DMARC en los encabezados de mensajes recibidos en buzones propios. Revisar los motivos de los seis rebotes de `news` y si se repiten en una misma dirección antes de cambiar la secuencia.
- [ ] **Bandeja de entrada.** Probar una entrega y un carrito con los [dos créditos gratuitos de GlockApps](https://glockapps.com/pricing/), usando datos de prueba sin accesos reales. Registrar resultados por proveedor y separar Principal, Promociones, spam y ausentes. Promociones cuenta como bandeja de entrada.

## Preguntas abiertas

- ¿Conviene integrar los webhooks de entregas, rebotes y quejas en el panel de Ateneo después del diagnóstico?
