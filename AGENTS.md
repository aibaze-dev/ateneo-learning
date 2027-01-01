# Guía para trabajar en Ateneo

Ateneo vende ebooks y apps con campañas de anuncios: una entrada (quiz o landing custom), un checkout con Stripe, ofertas de post-compra y la entrega después del pago. Es de uso personal de su dueño: un único usuario interno, una única cuenta de Stripe y compradores sin cuenta. Stack: React/Vite, Convex (backend y hosting estático), Better Auth.

## Errores de producción

Para priorizar issues de Sentry o investigar uno por enlace, ID o síntoma, usá la skill [ateneo-sentry](.agents/skills/ateneo-sentry/SKILL.md) con la CLI autenticada.

## Antes de editar

- [context.md](context.md): para qué es el producto y las decisiones acordadas. Si un cambio contradice una decisión, preguntá antes.
- [README.md](README.md): cómo funciona el sistema hoy. Si el README y el código no coinciden, vale el código.
- [docs/idiomas-y-monedas.md](docs/idiomas-y-monedas.md): cómo se vende en otro idioma y se cobra en otra moneda.
- [docs/venta-desde-apps.md](docs/venta-desde-apps.md): el contrato con las apps externas (rutas, errores y avisos de vuelta). Si cambia una respuesta, cambia la guía.
- [STYLE_GUIDE.md](STYLE_GUIDE.md): marca, formularios, estados y accesibilidad.
- `convex/schema.ts` es el modelo de datos.

## El modelo en dos líneas

Una **oferta** se arma una sola vez: productos (principal, bonos, extras, post-compra), checkout, descuentos y Meta Pixel. Un **mercado** es esa oferta en un idioma, con su dirección, su quiz, su landing custom y sus precios. En el código el mercado es la tabla `stores` y su id es `storeId`: no se renombran. En la interfaz del panel se dice siempre «mercado».

## Dónde vive cada cosa

- `convex/`: queries, mutations y actions; lo reutilizable en `convex/lib/`. Los módulos no admiten guiones en el nombre. No edites `convex/_generated/`.
- `shared/`: reglas puras que usan igual el servidor y el navegador (precios, idiomas, paleta, validaciones). Una regla que necesitan los dos lados va acá, no duplicada.
- `src/panel/`: el panel del vendedor, solo en español, con una carpeta por área (`offer/`, `products/`, `checkout/`, `market/`, `quiz/`, `analytics/`, `sales/`, `media/`, `global/`). `src/storefront/`: lo que ve el comprador. La tienda no importa nada del panel; el panel importa de la tienda para sus vistas previas.
- Cada lado carga su CSS: `src/panel/panel.css`, `src/storefront/checkout.css` y `purchase-pages.css`; la página de pago de las apps suma `src/storefront/app-checkout.css`. `src/styles.css` es solo la página de acceso.
- `src/lib/api.js`: todas las referencias a funciones de Convex que usa el cliente. `test/api-refs.test.js` las valida contra `convex/`.
- `src/config/`: marca (`brandData.json`), moneda base y zona horaria (`businessData.json`).
- `test/`: Vitest con `convex-test`. Lo que comparten los tests está en `test/helpers.js` (cuenta de admin, mocks de Stripe, Resend y el traductor, `openStore`, `startCheckout`, `paidSession`) y en los fixtures `campaign-fixture.js` y `translate-fixture.js`.

## Una regla, un lugar

Antes de escribir una constante, una validación o un helper, buscá si ya existe. Estos módulos son la única fuente de lo que nombran; lo nuevo del mismo tipo se suma ahí:

- `shared/limits.js`: límites y formatos que valida el servidor y muestran los formularios (productos por rol, entregables, descuentos, largos, email, color).
- `convex/lib/sold.ts`: qué vende un mercado. `convex/lib/buyer_orders.ts`: cuándo alguien «ya compró». `convex/lib/post_purchase.ts`: qué precio de la post-compra desbloqueó un comprador. `convex/lib/opt_outs.ts`: quién se dio de baja de las promociones. `convex/lib/email_origin.ts`: si una venta la trajo un email automático. `convex/lib/email_delivery.ts`: reintentos de email. Los enums los exporta `convex/schema.ts`.
- `convex/lib/deliveries.ts`: a qué productos tiene acceso un comprador (`accessOrders`, `ownedProductIds`) y cuáles no se le pueden volver a vender (`takenProducts`). `convex/app_checkout.ts`: qué puede comprar un comprador desde la app de la oferta (`appSale`); el pase, la lista `purchasable` y la comprobación previa al cobro preguntan ahí. `postOfferAttempts` (`convex/lib/post_purchase.ts`): los hijos de una compra que son intentos de su oferta de post-compra; lo que quiere decir «todo lo comprado después» lee los hijos tal cual. `shared/app-checkout.js`: las rutas de la página de pago de las apps y los avisos de vuelta. `shared/app-install.js`: cuándo una compra explica cómo instalar la app (`mainIsApp`) y qué pasos muestra.
- `convex/lib/email_templates.ts`: el HTML de todos los emails, con un solo armazón, pie y paleta.
- `src/lib/panel-routes.js`: todas las direcciones del panel (rutas, menú y links salen de ahí). `src/lib/format.js`: números, fechas e importes del panel, en un solo locale; nadie más llama a `Intl`.
- `src/panel/products/product-roles.js`: nombres e íconos de los roles de producto. `src/panel/offer/market-status.js`: si un mercado vende y qué le falta; el texto de cada problema es el del servidor.
- `src/storefront/storage.js`: todo acceso al storage del navegador y sus claves. `src/storefront/useStoreDocument.js`: idioma y título del documento.
- `.env.example`: la lista de variables; `test/env-example.test.js` falla si el código lee una que no está ahí.

## Reglas que no se rompen

- **Textos del comprador**: todo texto que lee un comprador vive en `shared/locales/` (un archivo por idioma) y se muestra en el idioma del mercado. Nada escrito en el JSX ni en un solo idioma. Para sumar un texto o un idioma, seguí «Agregar un idioma de tienda» del README.
- **Colores de las páginas de compra**: checkout, `/oferta`, `/post-purchase`, sus pop-ups y los mails salen de la paleta que arma `shared/purchase-theme.js` a partir de los colores del checkout de la oferta: el principal y las categorías que el vendedor eligió (`COLOR_ROLES`). Ningún color de marca va fijo en CSS ni en los emails; el color por defecto es `checkoutColor` de `brandData.json`. Un elemento nuevo usa el token de su categoría y, si es de una categoría con resaltado, se suma a `src/panel/checkout/color-roles.js`. Solo quedan fijos el verde (incluido) y el rojo (avisos).
- **Precios**: se cargan en la moneda base (`BASE_CURRENCY`) y al visitante se le muestra y se le cobra en la suya. La regla está en `shared/local-prices.js`; en el navegador se usa por `src/storefront/visitor-money.js`, que las páginas leen con los hooks de `visitor-prices.js`. No calcules precios locales en otro lado. El navegador dice qué quiere comprar; el importe lo decide el servidor.
- **Acceso**: el registro está cerrado y registrarse nunca otorga administración. El panel depende de la lista `ADMIN_EMAILS`. Toda función privada llama `requireAdmin` (`convex/lib/permissions.ts`) o `requireUser` (`convex/auth.ts`) y valida en el servidor. En React, esperá `useConvexAuth().isAuthenticated` antes de consultar datos privados.
- **Métricas del panel**: personas únicas, no visitas ni sesiones.
- **Datos**: se persisten en Convex. Nada de `localStorage` como base de negocio ni datos de demostración. Cada pantalla tiene estado vacío, de carga y de error.
- **Mismo código en desarrollo y producción**: el código no mira si las claves de Stripe son de prueba o reales (`sk_test_`, `cs_test_`, `livemode`); las de cada entorno deciden. Una función se prende con una variable. En la post-compra en un clic, `oneClickEnabled()` (`convex/quick_checkout.ts`) es el único lugar que lee `POST_PURCHASE_ONE_CLICK`: lo que **empieza** un cobro rápido la exige, y lo que lo **termina** (limpiar la tarjeta, consultar un pago en curso, bloquear el formulario normal) depende solo de lo ya guardado.
- **Venta desde la app**: un pedido `fromApp` es un hijo de la compra original que no es un intento de su post-compra. No dispara Meta Pixel ni emails comerciales, y no se le acredita a ninguno. Su pase viaja solo en el fragmento de la dirección y no se escribe en logs, en `console` ni en reportes de error. Ningún aviso de vuelta concede acceso.
- **Borrador y publicación** están separados en el checkout, el quiz y la landing custom: una edición no cambia una campaña activa hasta publicarla.

## Entorno y despliegue

- Los nombres de todas las variables están en `.env.example`. Nunca guardes credenciales en código, JSON, documentos o archivos versionados. Toda variable `VITE_` es visible en el navegador; las del backend se configuran en Convex.
- Cada push a `main` despliega a producción por GitHub Actions (`.github/workflows/deploy.yml`). Desde `develop`, `pnpm run deploy-no-commit` publica en el entorno de desarrollo. No despliegues ni hagas push sin que te lo pidan.
- Un cambio de esquema tiene que validar contra los datos que ya existen en el entorno donde se despliega.
- Al ampliar `convex/http.ts`, conservá las rutas de Better Auth y de Static Hosting. Las HTTP actions nuevas van bajo `/api/...`.

## Verificación

`pnpm test` y `pnpm build` tienen que quedar en verde. Lo que se ve, revisalo en el navegador en móvil y escritorio. Si algo no se pudo probar (un pago real, un deploy), decilo: no afirmes pruebas que no corriste. Cuando un cambio modifica cómo funciona el sistema, actualizá el README; cuando cambia una decisión, `context.md`.
