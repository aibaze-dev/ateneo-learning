# QA de la venta desde la app

Plan de prueba de punta a punta con una app externa integrada, contra **desarrollo**. Especificación: [venta-desde-apps.md](venta-desde-apps.md).

## Datos de la corrida

Completar antes de empezar:

- App: `<dirección de la app de prueba>`
- Ateneo de desarrollo: `https://adorable-viper-776.convex.site`
- Checkout del mercado, para comprar el principal: `<dirección>`
- Producto principal: `<id>` · Sección bloqueada (extra): `<id>`

## Reglas

- Solo desarrollo y Stripe en modo de prueba. Nada contra producción. Sin commits ni despliegues.
- Un comprador nuevo por caso de pago: email `dev+<caso>@aibaze.agency`. Primero compra el principal en el checkout del mercado (sin el extra) con `4242 4242 4242 4242`, y después entra a la app con ese email.
- Cada caso se corre en móvil (375 px) y en escritorio, salvo que diga otra cosa.
- Como evidencia alcanza el id del pedido y su estado. No registrar claves, pases, datos de tarjeta ni la dirección de la página de pago.
- Si un caso no se puede probar, anotarlo como «sin probar» con el motivo. No dar por bueno lo que no se vio.

## Casos

| Caso | Qué hacer | Qué tiene que pasar |
|---|---|---|
| A1 · Sin compra | Entrar a la app con un email que no compró | No entra |
| A2 · Con el principal | Entrar con un comprador nuevo | Entra. La sección aparece bloqueada, con precio y moneda |
| B1 · Ir a pagar | Tocar «desbloquear» | Página de Ateneo con el producto, el mismo precio y el email fijo. La barra de direcciones no muestra nada después de `/app-checkout` |
| B2 · Volver sin pagar | Cargar algo en la sección (un formulario), ir a pagar y tocar «Volver a la app» | Vuelve a la app, la dirección queda sin `?ateneo=` y lo cargado sigue ahí |
| B3 · Atrás sin pagar | Igual que B2, con el botón Atrás del navegador | Lo cargado sigue ahí |
| C1 · Tarjeta | Pagar con `4242 4242 4242 4242` | Vuelve sola a la app, la sección se desbloquea sin volver a entrar y llega el email de entrega con el link de esa sección |
| C2 · 3D Secure | Pagar con `4000 0025 0000 3155` y completar la verificación | Igual que C1 |
| C3 · Verificación cancelada | Misma tarjeta, cancelar la verificación | Queda en la página de pago, sin cobro, y se puede reintentar |
| C4 · Rechazo y reintento | Pagar con `4000 0000 0000 0002` y después con `4242…` sin salir de la página | Error en la página; el segundo intento cobra. Un solo cobro en total |
| C5 · Importe | En C1, comparar | Lo cobrado es lo que mostraban el botón de la app y la página de pago |
| D1 · Recargar | Después de C1, recargar la app | No repite el mensaje de éxito |
| D2 · Atrás después de pagar | Después de C1, tocar Atrás | No muestra el formulario de pago ni repite el mensaje de éxito |
| D3 · Ya lo tiene | Después de C1, intentar comprar lo mismo | No se puede: la sección ya está desbloqueada y no ofrece comprar |
| D4 · Otro navegador | Entrar con el email de C1 en una ventana privada | La sección está desbloqueada |
| E1 · Panel | Abrir «Cobros y entregas» del mercado | El pedido de C1 figura como «Desde la app», pagado, con su entrega |
| E2 · Compra original | Abrir la página de la compra original del comprador de C1 | Lista también la sección comprada, y no muestra «retomá tu pago» |
| E3 · Sin emails de más | Dejar un pago sin terminar (B2) y revisar al comprador | Ningún email comercial nuevo por ese intento |

## Fuera de esta corrida

Lo prueba una persona, porque no se puede automatizar:

- Apple Pay y Google Pay en un teléfono real, y si aparece Link.
- Confirmación demorada: deshabilitar el endpoint de webhooks de prueba en Stripe, pagar, ver la vuelta con `pending`, rehabilitarlo y reenviar el evento.

## Resultado

Completar una fila por caso: móvil, escritorio, pasa o falla, y el id del pedido. Ante una falla, anotar qué se hizo, qué se esperaba y qué se vio.
