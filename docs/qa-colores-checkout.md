# QA: colores del checkout por categoría

**Pendiente.** Para ejecutar después de desplegar el cambio de colores por categoría. El editor del panel no inicia sesión en `localhost` contra el backend de prueba, así que estos casos se miran en el entorno de prueba desplegado, con sesión iniciada en el panel. Los pagos de prueba siguen las reglas del [QA de los checkouts alineados](qa-checkouts-alineados.md).

## Sin cambios para lo publicado

- [ ] Una oferta que solo tiene color principal se ve igual que antes en checkout, `/oferta`, poscompra, pop-ups y email de entrega. Comparar con capturas previas al deploy.
- [ ] Una oferta que tenía color propio de franja lo conserva solo en la franja, hasta que se cambie en el editor.
- [ ] En `/oferta` se ven los números de paso junto a «Datos de contacto» y «Medio de pago».

## Sección «Colores» del editor

- [ ] Seis filas: Color principal, Botón de compra, Franja y encabezados, Acentos, Fondos, Secciones oscuras. Las que nadie eligió dicen «Automático» y muestran el tono que hoy usa la página.
- [ ] Elegir un color con el selector y pegando un hex. Un hex incompleto avisa y no cambia nada.
- [ ] «Volver a automático» en una fila y «Volver todas las categorías a automático».
- [ ] Un acento claro (por ejemplo `#ffe45c`) avisa que se usa más oscuro. Un fondo oscuro (por ejemplo `#111827`) avisa en la fila y el servidor rechaza guardarlo con el mismo motivo.
- [ ] Guardar borrador no cambia lo que ve el comprador. Publicar, sí, en todos los mercados de la oferta.
- [ ] «Copiar prompt de color» sigue funcionando y el color que manda el agente no borra las categorías elegidas.

## La vista previa señala lo que cambia

Para cada fila, en vista de celular y de escritorio:

- [ ] Al enfocar el selector, la vista previa resalta los elementos de esa categoría y los trae a la vista.
- [ ] Mientras se mueve el selector, el color cambia en vivo y el resaltado no mueve el diseño.
- [ ] «Secciones oscuras» lleva la vista previa a la ruleta cuando la página abierta no tiene ninguna sección oscura. No cambia de pestaña del editor.
- [ ] Unos segundos después de salir del campo, el resaltado desaparece.
- [ ] Tocar la franja «Pago seguro» en la vista previa abre «Colores».
- [ ] Recorrer con un color por categoría todas las páginas de la vista previa: checkout, salida del checkout, oferta del checkout, página de oferta, último descuento, poscompra (oferta, ruleta, una oportunidad más, última), gracias y celebración. Ninguna queda con partes sin estilo.
- [ ] «Email de entrega»: muestra el email con los colores del formulario, también sin guardar.

## Comprador

- [ ] Con una oferta de prueba con las cinco categorías elegidas y publicada: checkout, `/oferta`, poscompra y gracias en móvil y escritorio. Todo texto se lee sobre su fondo.
- [ ] Formulario de Stripe: la pestaña activa y el foco usan el color de acentos.
- [ ] Un pago de prueba y revisión del email recibido: encabezado en el color de franja, fondo en el color elegido, ningún tono anaranjado si la oferta no es naranja.
