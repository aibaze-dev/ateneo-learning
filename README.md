# Ateneo · React + Convex

Aplicación para vender ebooks y apps con un quiz o una landing propia, un checkout con Stripe y la entrega después del pago. Frontend Vite, backend y hosting estático en Convex, acceso con Better Auth. No necesita Vercel.

Este archivo es la referencia técnica: describe cómo funciona el sistema hoy. Los demás documentos:

- [AGENTS.md](AGENTS.md): guía para agentes de IA (el modelo, las reglas del proyecto, despliegue y verificación).
- [context.md](context.md): para qué es el producto y las decisiones acordadas.
- [docs/idiomas-y-monedas.md](docs/idiomas-y-monedas.md): pasos para vender en otro idioma y cómo se cobra en otra moneda.
- [docs/ofertas-y-mercados.drawio](docs/ofertas-y-mercados.drawio): diagrama del modelo.
- [STYLE_GUIDE.md](STYLE_GUIDE.md): marca, espaciado, formularios, estados y accesibilidad.

El esquema es `convex/schema.ts`. Si este archivo y el código no coinciden, vale el código.

## Desarrollo

La interfaz usa shadcn/ui, Tailwind CSS 4 y Montserrat local. Los componentes reutilizables están en `src/components/ui`; `components.json` permite agregar más con el CLI de shadcn.

```sh
pnpm install
pnpm backend
```

Si el proyecto ya está preparado, copiá `.env.example` a `.env.local` y ejecutá `pnpm dev` para usar el Convex configurado. Para un backend de desarrollo separado, `pnpm backend` configura el deployment de desarrollo y `.env.local`; en otra terminal, `pnpm dev`.

El frontend usa `VITE_CONVEX_URL` para queries y mutations y `VITE_CONVEX_SITE_URL` para auth (si falta, se deriva de la URL `.convex.cloud`). Better Auth guarda usuarios y sesiones en su componente. El sitio es público; el acceso a los datos se controla en el backend.

## Publicación

GitHub Actions publica en producción con cada push a `main`, directo o al fusionar un PR. El workflow ejecuta los tests y después `pnpm run deploy-no-commit` con el environment `production`. Ver [configuración y verificación del deploy](.github/README.md). Antes de publicar, revisá la compatibilidad de los datos del destino y el [procedimiento de recuperación de ventas](#despliegue-de-recuperación-de-ventas).

### Comandos locales

Desde `develop`, `pnpm run deploy-no-commit` publica los cambios locales del backend y del sitio en el proyecto de desarrollo sin hacer commit ni push. En esa rama el script (`scripts/deploy.mjs`) exige `CONVEX_DEPLOYMENT=prod:adorable-viper-776`, una `CONVEX_DEPLOY_KEY` de ese mismo deployment y `VITE_CONVEX_SITE_URL=https://adorable-viper-776.convex.site`. El prefijo `prod:` identifica el deployment productivo del proyecto de desarrollo. El script carga `.env` si existe y da prioridad a las variables ya exportadas en la terminal.

En `main` sigue disponible `deploy-no-commit` con el destino que indica la clave. Para publicar en producción por Actions, hacé un push normal a `main` o fusioná un PR. `pnpm run deploy -- "mensaje del commit"` solo funciona en `main`: hace commit y push y además ejecuta una publicación local, así que evitalo en ese flujo.

Al terminar la subida, `scripts/verify-deploy.mjs` compara por SHA-256 el HTML público y todos los archivos JS/CSS de `dist`, incluidos los chunks diferidos, y vuelve a consultar el HTML al final para detectar un deploy simultáneo. Usa `VITE_CONVEX_SITE_URL` (o `SITE_URL`) como destino. Un archivo distinto o faltante, un timeout o un error HTTP devuelven error. Si todo coincide, la consola muestra `Deploy OK` con fecha y hora UTC.

Para comprobar el sitio sin publicar: `pnpm run deploy:verify`. Carga `.env` y compara el sitio con el `dist` local; no reconstruye ni modifica nada.

Cada deploy borra los archivos del anterior. Si falla la carga de una pantalla o un idioma requerido, `src/lib/stale-build.js` permite una recarga por minuto y por pestaña. Sin acceso al almacenamiento de sesión se evita el reintento automático. Las descargas de Sentry y Clarity y las precargas en segundo plano quedan fuera de ese mecanismo, incluso si el navegador omite la URL del archivo que falló.

El componente `@convex-dev/static-hosting` construye Vite, despliega Convex y sube `dist`. La app queda en `https://<deployment>.convex.site`. El router registra `/api/auth/*` antes del catch-all del sitio. No agregar `httpPrefix` al componente: duplicaría el prefijo de auth. Las HTTP actions nuevas declaran su ruta `/api/...`. Las queries y mutations del cliente usan la URL `.convex.cloud`.

`CONVEX_DEPLOY_KEY` queda fuera del frontend y del repositorio. El `.env` local es solo para desarrollo.

## Base y contrato de generación

La app está construida sobre la base de proyectos de Ateneo (React/Vite, Convex, Better Auth, Static Hosting). De esa base se conserva:

- `src/config/brandData.json`: `name`, `shortName`, `logoUrl` (`/company-logo.svg`), `checkoutColor` (el color por defecto del checkout y de los mails). El color del panel está en `src/theme.css`. Nunca poner credenciales en este JSON.
- `src/config/businessData.json`: `currency` y `timeZone`. De acá salen la moneda base (`BASE_CURRENCY` en `shared/currencies.js`) y la zona horaria de las fechas de negocio. Cambiar el JSON no convierte importes ni migra fechas.
- `src/App.jsx` exporta la app; `src/theme.css` tiene los imports de Tailwind y fuente y los tokens; `src/styles.css`, la composición de lo que no es panel ni tienda (la página de acceso). Cada lado carga su composición con su chunk: el panel, `src/panel/panel.css`; el checkout, `src/storefront/checkout.css`; `/post-purchase`, `/soporte` y la oferta post-compra, `src/storefront/purchase-pages.css` y `post-purchase.css`. El alias `@/` apunta a `src/`.
- `src/main.jsx` monta `ConvexBetterAuthProvider`. `src/lib/auth-client.js` exporta `authClient`; `src/components/AuthPanel.jsx` es el formulario de acceso.
- No modificar el workflow, los scripts de deploy, el entrypoint, `convex/convex.config.ts`, `convex/auth.config.ts`, `convex/lib/auth_origins.js` ni `src/lib/auth-client.js`. Al ampliar `convex/http.ts`, conservar las rutas de auth y de hosting.

[Documentación oficial de Static Hosting](https://github.com/get-convex/static-hosting).

## Autenticación y permisos

El registro email/contraseña está cerrado (`disableSignUp` en `convex/auth.ts`): hay un único usuario interno y los compradores no tienen cuenta. Solo se abre con `AUTH_SIGNUP_ENABLED=true` en Convex, sin verificación de email y sin otorgar roles. El acceso al panel depende de `ADMIN_EMAILS`. La contraseña se cambia desde el ícono de llave al pie del sidebar (`src/panel/ChangePasswordDialog.jsx`): pide la actual, exige 12 caracteres o más en la nueva y cierra las sesiones de los otros dispositivos.

Cada query o mutation privada llama `requireUser(ctx)` (`convex/auth.ts`) o `requireAdmin(ctx)` (`convex/lib/permissions.ts`) y comprueba propiedad y permisos en el servidor. El ID autenticado sale de `user._id`, nunca de un argumento del navegador. En React, `useConvexAuth()` espera la autenticación de Convex antes de ejecutar queries privadas (`useQuery(ref, isAuthenticated ? {} : 'skip')`); la sesión de Better Auth por sí sola no confirma que Convex esté conectado.

Se admiten el sitio propio (`SITE_URL` y `CONVEX_SITE_URL`) y los orígenes exactos de `BETTER_AUTH_TRUSTED_ORIGINS` (separados por coma). Ninguna dirección local se admite por sí sola: para entrar desde `pnpm dev` contra un deployment cuyo `SITE_URL` no es local, sumá `http://localhost:5173` a `BETTER_AUTH_TRUSTED_ORIGINS` de ese deployment. Producción no la lleva. Un preview temporal se registra con `ATENEO_AUTH_PREVIEW_ORIGIN` y `ATENEO_AUTH_PREVIEW_EXPIRES_AT`. No se confía globalmente en dominios de Vercel, E2B ni Convex.

`BETTER_AUTH_SECRET` y `SITE_URL` se configuran en Convex. Para un deployment de desarrollo creado a mano: un `BETTER_AUTH_SECRET` aleatorio y `SITE_URL=http://localhost:5173`. `CONVEX_SITE_URL` lo da Convex. El prefijo de almacenamiento del cliente de auth es `ateneo-<siteUrl>`.

No hay recuperación de contraseña, OAuth ni MFA.

## Ofertas y mercados

### Explicado simple

La **oferta** es lo que se vende, armado una sola vez: los productos, los descuentos, los Meta Pixel y el checkout. Cada **mercado** es esa oferta en un idioma: una tienda con su dirección, sus precios, su quiz y su landing custom. El quiz y la landing custom son las puertas de entrada; el checkout es la caja, la misma para todos los mercados.

1. Al crear la oferta, elegís el idioma del primer mercado. El formulario no preselecciona ninguno. El idioma elegido queda como el original de la oferta.
2. En la oferta se cargan los productos con su lugar (principal, bonos, extras y post-compra) y sus archivos por idioma. En el mercado se cargan los precios.
3. En la oferta se configura y se publica el checkout. En el mercado se arma un quiz, se sube una landing custom o se abre el checkout solo.
4. Para vender en otro idioma se abre otro mercado: el checkout y los productos se traducen, el mercado recibe una copia traducida del quiz del original, y se cargan sus precios y sus archivos.
5. El visitante entra por la landing custom, por el quiz o directo al checkout. Todos los caminos llegan al mismo checkout, con los precios de ese mercado calculados en el servidor.
6. El webhook de Stripe confirma el pago; después se habilitan la entrega y la oferta post-compra.

```mermaid
flowchart LR
  O[Oferta: productos, descuentos, pixel y checkout] --> M[Mercado: idioma, dirección y precios]
  M --> C[Landing custom del mercado]
  M --> Q[Quiz del mercado]
  M --> D[Checkout abierto solo]
  Q --> R[Resultado]
  C --> P[Checkout de la oferta]
  R --> P
  D --> P
  P --> W[Webhook confirma el pago]
  W --> E[Entrega y post-compra]
```

### Modelo

- **Oferta** (`offers`, `convex/offers.ts`): nombre interno, idioma original (`sourceLanguage`, el de su primer mercado; no cambia una vez que hay contenido o una tienda), activación y descuento de la post-compra (`postPurchase`), downsell del principal (`downsell`: activación, porcentaje, textos del cartel y de `/oferta`, video opcional), Meta Pixel (`tracking.metaPixelIds`), la carpeta desde la que se importan sus productos (`importFolder`) y el checkout (`purchaseDraft` y `purchasePublished`). `offers.open` crea una oferta con su primer mercado. Tanto `offers.open` como `offers.create` activan el downsell del producto principal al 25 % al crear la oferta. Las ofertas existentes conservan su configuración.
- **Productos** (`products`, `convex/products.ts`): cada producto pertenece a una sola oferta; no hay catálogo compartido. Tiene un lugar (`role`: `main`, `bonus`, `upsell` o `post_purchase`; hasta 1 principal, 20 bonos, 10 extras y 1 de post-compra) y un tipo. Un `e-book` entrega una lista de documentos o enlaces por idioma (`files[{ language, deliverables }]`, hasta 30 por idioma; cada entregable es `{ title, url, kind }` con `kind` `file` o `link`). Una `app` es una web-app alojada afuera: entrega un único link (`appUrl`), el mismo en todos los idiomas, y decide quién entra consultando `POST /api/orders/paid-exists`. El nombre y la descripción se escriben en el idioma original; `texts` guarda los de cada otro idioma. La portada también es por idioma: `coverUrl` es la del idioma original y `covers` las de los demás; un idioma sin portada propia muestra la original (`storeProductCover` en `shared/product-copy.js`). El producto no tiene precio, estado ni idioma propios.
- **Mercado** (`stores`, `convex/stores.ts`, `convex/lib/markets.ts`): la oferta en un idioma, con su subdominio, su estado (`draft` o `active`), su tabla de precios y la opción `directCheckout`. Una oferta tiene un solo mercado por idioma y el idioma no cambia. `openStore` es el único lugar donde se crea una tienda; lo usan `stores.create` y `offers.open`. Un mercado nuevo arranca con la tabla de precios y la opción `directCheckout` del mercado original, salvo que quien lo abre mande sus propios precios. Eliminar un mercado (solo si no tiene visitas, contactos ni compras) borra también su quiz y su landing custom; los productos y el checkout son de la oferta y quedan.
- **Precios** (`stores.prices[{ productId, price?, reference? }]`): en la unidad menor de la moneda base (USD). `price` es lo que se cobra; `reference` es el precio tachado o, en un bono, su valor informativo. El precio de referencia tiene que ser mayor al de venta. Un extra o un producto de post-compra sin precio no se ofrecen en ese mercado. Los cambios se aplican sin volver a publicar nada. La moneda no se elige: ver «Idiomas de tienda y monedas de cobro».
- **Historial de precios** (`priceChanges`): cada vez que se guarda la tabla de un mercado (`stores.setPrices`) queda una fila por cada producto cuyo `price` cambió: `{ storeId, productId, oldPrice?, newPrice? }`, en la unidad menor de la moneda base; la fecha es `_creationTime`. Un importe ausente significa que el producto no se vendía en ese mercado antes, o que dejó de venderse. No registra el precio tachado, los precios con los que se abre un mercado, los descuentos de la oferta ni el borrado de un producto. El panel no lo muestra: está para analizar la base contra las ventas. Se borra junto con el mercado.
- **Quiz y landing custom** (`landings`): una fila por oferta, idioma y tipo (`kind: 'quiz' | 'custom'`). Son del mercado de ese idioma: se editan y se publican desde él.
- **Traducción** (`translations`): lo que la oferta dice en cada otro idioma. Ver «Traducción de la oferta».
- **Lo que cuelga de la tienda**: órdenes, transacciones, visitas, presencia, totales de Meta Ads, sesiones de quiz, emails de recuperación y soporte. Las órdenes guardan además `offerId`.

**Cuándo vende un mercado.** Nace `active`: el estado es el interruptor del vendedor para sacarlo del aire (`draft`), no un paso a completar. Vende cuando está activo y no le falta nada (`isSelling` en `convex/lib/sale.ts`): producto principal con precio, las fichas del principal y de los bonos traducidas a su idioma y, por cada producto que entrega (principal, bonos y los que tienen precio), un archivo en su idioma; a una app le alcanza con su link. Hasta entonces no es público, así que nunca cobra algo que no puede entregar. Mientras vende, los cambios que lo dejarían sin poder vender se rechazan (`keepSelling`); un mercado que todavía no vende se edita libremente. `resolveSale` arma lo que un mercado vende hoy: los productos y descuentos de su oferta con los precios de ese mercado.

**Nombre público.** El nombre de la oferta es interno. El checkout, la entrega, el soporte y los emails usan la marca del checkout (`footer.brandName`) o, si está vacía, el nombre del producto principal en el idioma del mercado. En el panel, una tienda se identifica por el nombre de la oferta y su idioma (`offerName` / `marketName`).

### Importar productos con un prompt

La pantalla **Productos** tiene **Importar con un prompt** (`ProductImport` en `src/panel/products/ProductsPage.jsx`). Abre un pop-up que pide el idioma (uno de los mercados abiertos) y la carpeta de la oferta en el proyecto del agente, y copia el prompt. El vendedor lo pega en el agente que tiene los archivos, que sube cada PDF con su imagen y deja todo cargado de una vez. El resultado es el de cargarlos a mano: la misma subida, los mismos límites y el mismo guardado (`createProduct` y `updateProduct` en `convex/products.ts`, que usan el formulario y la importación). El contrato y el prompt están en `shared/product-import.js`. Requiere `UPLOAD_TOKEN`.

El mercado al que se manda la ficha decide qué hace:

- **Mercado original: la primera carga.** Crea los productos, cada uno como un `e-book` con su portada y un entregable PDF titulado como el producto. Uno que la oferta ya tiene, con el mismo lugar y el mismo nombre, se deja como está.
- **Otro mercado: un idioma nuevo.** No crea nada: a cada producto que ya existe le agrega su PDF, su portada, su nombre y su descripción en ese idioma, como si el vendedor llenara esa pestaña de la ficha. Los textos quedan como escritos a mano y no se vuelven a traducir; sin descripción, esa la sigue escribiendo el traductor, y sin portada el idioma muestra la original. Cada producto de la ficha lleva el `productId` del producto al que corresponde: el prompt lista los productos con su id y el agente los empareja por el número del archivo (`bono-1` es el mismo producto en todos los idiomas). Uno que ya tiene archivo en ese idioma se deja como está.

Lo que vale para los dos:

- El pop-up lista los mercados abiertos, el original primero, con lo que le falta a cada uno (`importMarkets`). Un idioma con todos sus archivos no se ofrece, y ninguno que no sea el original antes de la primera carga. No hay otra condición: ni precios, ni órdenes frenan la importación. Sin el mercado original abierto, la pantalla lo dice en lugar del botón.
- La carpeta de la oferta se guarda en la oferta (`offers.importFolder`, con `offers.update`) y la próxima vez viene cargada. El prompt arma la ruta con ella y con la carpeta del idioma, que es su nombre en español en minúsculas y sin acentos (`languageFolder`): `OFERTAS_CREADAS/<carpeta>/espanol/`, `…/ingles/`.
- Carpetas que lee el agente, dentro de la del idioma: `producto/` (principal), `bonos/` (`bono-N-<nombre>`), `upsells/` (`upsell-N-<nombre>`) y `post-purchase/`. Cada producto lleva un PDF y una imagen: el mockup o, si no hay, la portada. El nombre sale del archivo o del título del PDF y la descripción, del contenido del PDF. Ante una duda (un producto sin PDF, archivos fuera de la convención, un archivo que no sabe a qué producto va), el prompt le pide al agente que pregunte antes de subir nada.
- `POST /api/products/upload-url` (`PRODUCT_UPLOAD_URL_PATH`): devuelve `{ uploadUrl }`, una dirección de Convex Storage para un archivo, la misma que usan los campos de archivo del panel. El agente manda ahí el archivo con su `Content-Type` real y recibe `{ storageId }`. No pasa por una HTTP action, que no admite los 100 MB que puede pesar un PDF.
- `POST /api/products/import/<storeId>` (`PRODUCT_IMPORT_PATH`): la ficha, `{ "products": [{ "role", "productId"?, "name", "description", "cover", "file" }] }`, con `cover` y `file` los `storageId` de la imagen y del PDF. En la primera carga el orden de la lista es el de los bonos y los extras. Se guardan todos o ninguno (`products.importMarket`). Respuesta: `{ ok, created, updated, skipped, missing }`. `created` y `updated` traen `{ role, name, productId, file: { bytes }, cover?: { bytes } }` y el agente compara `bytes` con el tamaño de su archivo; `missing` son los productos de la oferta que siguen sin archivo en ese idioma. Errores: 401 (token), 404 `store_not_found` y 422 `invalid_import` con `errors`.
- El servidor valida que cada archivo exista, su tipo y su tamaño con `mediaError` (`shared/media.js`) y, solo acá, que el entregable sea un PDF. En un idioma nuevo valida además que el `productId` sea de la oferta, que el lugar coincida, que no sea una app y que no venga dos veces. La importación no borra nada del storage, ni siquiera un archivo rechazado: los ids los manda el agente y uno podría ser de un archivo que ya está en uso.
- Las imágenes siguen la receta del panel, que el prompt arma con las constantes de `shared/media.js` (`IMAGE_MAX_SIDE`, `IMAGE_QUALITY`, `COMPRESSIBLE_IMAGE_TYPES`): solo JPG y PNG pasan a WebP, sin agrandar, conservando la transparencia y el original si no pesa menos. El servidor no procesa imágenes.
- Enlaces, apps, precios y la activación de la post-compra se cargan en el panel.
- No hay borrador: lo importado se corrige en la ficha de cada producto. Ver «Carga de archivos» para lo que pasa con un archivo que se quita.

### Qué cuenta el panel en «Mercados»

El menú, el inicio de la oferta y el del mercado usan la misma lista (`offers.checklist` y `marketStatus`). El número suma tareas. Al desplegar el mercado se puede abrir la pantalla que resuelve cada una.

- **Para vender** se revisan el producto principal y su precio, los archivos y las fichas necesarias, el subdominio, el estado activo y una entrada publicada. La landing, el quiz y el checkout directo son alternativas para una sola tarea. Aunque falte el principal, se revisan los bonos, los extras con precio y la post-compra habilitada con precio.
- **Sin bloquear la venta** se cuentan las demás fichas por traducir, los textos de la oferta agrupados en una tarea y los cambios guardados sin publicar. Una ficha que ya figura en «Para vender» se cuenta una sola vez. El checkout es compartido y sus cambios aparecen en todos los mercados. El quiz y la landing custom suman una tarea cada uno en su mercado si el borrador difiere de la versión pública. Un borrador sin versión pública no suma otra tarea.
- **Opcionales sin precio** se muestran aparte y quedan fuera del total. Cuando solo quedan tareas que permiten vender, el resumen dice «En venta» e indica cuántas quedan.

### Qué muestra la dirección de un mercado

`homeOf` (`convex/lib/landing_records.ts`) decide, en este orden:

1. su landing custom publicada;
2. si no, su quiz publicado;
3. si no, su checkout, cuando el mercado tiene activado «Abrir el checkout sin landing ni quiz» (`stores.directCheckout`, en el inicio del mercado; requiere subdominio);
4. si no, nada: la tienda no está disponible.

| Ruta pública | Contenido |
| --- | --- |
| `/` | La landing custom publicada. Sin ella, redirige a `quiz` o a `checkout` conservando los parámetros de campaña |
| `/quiz`, `/quiz/resultado` | El quiz del mercado y el resultado de la sesión del visitante |
| `/checkout` | El checkout de la oferta con los precios del mercado |
| `/oferta` | La oferta con descuento del downsell, si está activo |
| `/post-purchase?session_id=…` | Confirmación, oferta post-compra y entrega. `/gracias`, su dirección anterior, redirige acá |
| `/baja?id=…` | Baja de los emails promocionales |
| `/soporte` | Formulario y chat de soporte |

Las rutas funcionan en `<subdominio>.<dominio base>` y con el prefijo `/l/<subdominio>` en el dominio base. La ruta `/l/…` no necesita configuración extra. El subdominio requiere DNS y dominio en el hosting; no asumir soporte wildcard. `/custom` redirige a la raíz conservando parámetros y fragmento.

Publicar o despublicar el quiz o la landing custom de un mercado no toca al otro ni a los demás mercados (`quizzes.publish`, `custom_landings.publish`, `landings.unpublish`). Guardar un borrador nunca cambia lo que ve el comprador.

**Subdominio.** Es de la tienda y se escribe solo desde dos lugares, los dos a través de `setAddress` (`convex/lib/address.ts`): al abrir el mercado (`openStore`) y desde su Configuración (`stores.setSubdomain`). Guardar un quiz o una landing custom nunca lo toca. Sin subdominio, la tienda no tiene link para compartir y el inicio de la oferta lo marca como pendiente.

**Órdenes.** `orders.origin` es `quiz`, `custom` o `direct`. El origen dice de dónde vino el comprador; la orden no guarda otra referencia a la landing. Una compra con origen `quiz` exige una sesión completa de ese mercado. Quien abrió el checkout desde la landing custom sigue comprando aunque el vendedor la despublique, mientras la tienda venda de otra forma. `pageViews.origin` usa los mismos valores.

## Checkout de la oferta

El checkout es de la oferta: un solo documento para todos sus mercados. Se edita en **Oferta → Checkout** (`/panel/ofertas/:offerId/checkout`, `src/panel/checkout/OfferCheckoutPage.jsx`, `CheckoutEditor.jsx`) y lo sirve `convex/offer_checkout.ts`; todas sus funciones reciben `offerId`.

- `get`: el borrador (`draft`) y lo publicado (`published`, `null` hasta la primera publicación).
- `saveDraft`: guarda en `offers.purchaseDraft`. No cambia lo que ve el comprador.
- `publish`: pasa el borrador a `offers.purchasePublished` para todos los mercados. Antes, el panel traduce lo pendiente del checkout; el servidor rechaza la publicación si a algún mercado en otro idioma le falta la traducción de un texto.
- `preview`: lo que la vista previa necesita para mostrar el checkout como lo vende un mercado (`?mercado=` elige cuál): lo que ese mercado vende y la traducción de su idioma. La vista previa usa los componentes públicos en celular y escritorio y no crea sesiones, pedidos ni eventos.

En **Ampliar vista previa** podés agregar extras, simular el pago y recorrer la confirmación, la oferta, la ruleta y el segundo pago. El simulador usa precios base en USD y muestra los accesos del mercado con las descargas deshabilitadas. El selector permite saltar a una pantalla o probar errores. **Reiniciar recorrido** vuelve al checkout después de un pago simulado o reinicia la pantalla elegida.

Una oferta que nunca guardó un checkout usa el predeterminado (`EMPTY_CHECKOUT`, `shared/checkout-content.js`), así que el checkout funciona sin publicar nada.

**Qué guarda el documento** (`checkoutContent` en `convex/schema.ts`; validación en `cleanCheckout`, `convex/lib/purchase.ts`): solo lo que edita el vendedor.

- El checkout v2 se aplica a todas las ofertas y mercados. `upgradeCheckout` adapta por separado el borrador y la publicación al leerlos, sin escribir en la base. La barra con reloj, la tarjeta de producto, el resumen plegable en móvil, los pasos numerados, la actividad y los sellos de confianza son comunes. Se conservan los colores válidos y la configuración compatible de salida y post-compra. Los avisos de ejemplo empiezan apagados y se pueden activar en el editor nuevo.
- `postOptions` y `popupOptions`: qué muestra la oferta post-compra y qué pop-ups se abren (oferta al volver atrás en el checkout, ruleta de la post-compra y modal que la muestra a quien se va sin girarla, secuencia de emails comerciales, ayuda de pago y último descuento).
- `postPurchaseBenefits` y `postPurchaseVideo`: beneficios (hasta 6) y video de la oferta post-compra.
- `guarantee` usa devolución del dinero de por vida para compras anteriores y futuras. Se solicita por soporte con el email de compra. Los plazos antiguos se ignoran. La actualización no modifica pedidos ni genera reembolsos.
- `footer` contiene la marca, los enlaces de términos, privacidad y devoluciones, y el nombre del cargo verificado por el vendedor. Ese nombre se incluye únicamente en el correo de entrega y no configura Stripe. El checkout muestra las tres etiquetas legales como texto hasta que se publica cada URL. El pie de pago muestra «© 2027 Ateneo Learning» en todos los mercados. El enlace a soporte se mantiene en la entrega y sus correos.
- `purchaseStyle.accentColor`: el color.

Los textos fijos de las páginas de compra (botones, avisos, errores, etiquetas de `/post-purchase`, textos de los pop-ups) no se guardan: salen de `shared/locales` en el idioma de cada mercado. `purchaseContent` (`convex/lib/purchase.ts`) arma lo que muestran las páginas de compra de un mercado: el checkout publicado, traducido a su idioma y pintado con su color.

**Colores.** Se definen solo en el checkout de la oferta (`purchaseStyle`, un hex de seis dígitos por color) y los toman `/checkout`, `/oferta`, `/post-purchase`, sus pop-ups, la oferta post-compra y los emails al comprador. El color principal (`accentColor`) es la base: sin uno, se usa el color por defecto (`checkoutColor` de `src/config/brandData.json`, que `shared/purchase-theme.js` lee como `DEFAULT_ACCENT`). Cada categoría es opcional y, vacía, sale del principal:

| Campo | Categoría | Pinta |
|---|---|---|
| `buttonColor` | Botón de compra | «Accede ahora», «Pagar», los botones de las ofertas y los de acceso («Descargar», «Ir al sitio») de la página de gracias y de los emails |
| `bandColor` | Franja y encabezados | La franja «Pago seguro», la cabecera de gracias, la portada de la celebración y el encabezado de los emails |
| `highlightColor` | Acentos | Números de pasos, enlaces, bordes de lo seleccionado, foco y la pestaña activa de Stripe (`stripeAppearance` en `src/storefront/CheckoutPayment.jsx`) |
| `backgroundColor` | Fondos | El fondo de las páginas y los bloques destacados |
| `darkColor` | Secciones oscuras | La ruleta y la invitación de las ofertas |

- `purchaseTheme(style)` resuelve todos los tonos en hex. Las páginas los reciben como variables `--purchase-*` y los emails leen los mismos (`palette` en `convex/lib/email_templates.ts`). Con solo el color principal, la paleta es la que tenía cada checkout antes de las categorías (`test/purchase-theme.test.js` lo fija tono por tono).
- El texto no se configura: el de botones, franja y encabezados se calcula por contraste, y un acento claro se oscurece hasta leerse. El fondo solo admite tonos claros (`isLightBackground`): el servidor rechaza uno oscuro (`cleanPurchaseStyle` en `shared/checkout-content.js`). El verde de incluido y ahorro y el rojo de avisos quedan fijos.
- `checkout.urgencyColor` es el color que un checkout guardó para la franja sola, antes de que franja y encabezados compartieran uno. Sigue pintando solo la franja. En el editor aparece en la fila «Franja y encabezados»: al cambiarlo pasa a `bandColor`.
- En el panel, la sección «Colores» (`src/panel/checkout/ColorFields.jsx`) tiene una fila por categoría, con selector, hex para pegar, estado (propio o automático) y vuelta a automático. Los nombres salen de `COLOR_LABELS` y lo que pinta cada una de `src/panel/checkout/color-roles.js`. Al editar un color, la vista previa resalta los elementos que pinta y, si la página abierta no muestra ninguno, salta a una que sí (`CheckoutFrame.jsx`). Al revés, tocar la franja de la vista previa abre «Colores».
- «Página de la vista previa» incluye **Email de entrega**: el HTML que arma el servidor para una compra de ejemplo de ese mercado, con los colores del formulario aunque no estén guardados (`offer_checkout.previewEmail`). No se envía nada. Los casos a mirar después de publicar están en el [QA de colores](docs/qa-colores-checkout.md).

La pantalla Checkout tiene **Copiar prompt de color** (`checkoutColorPrompt`): el vendedor lo pega en el agente que armó su landing, que lee el color principal de esa landing y lo manda con `POST /api/offers/checkout-color/<offerId>` (`CHECKOUT_COLOR_PATH`, `convex/http.ts`), con el `UPLOAD_TOKEN` como bearer y cuerpo `{ "color": "#rrggbb" }` (`""` vuelve al color de la marca). Queda en el borrador del checkout (`offer_checkout.uploadColor`), sin tocar las categorías que el vendedor eligió, y llega al comprador con «Publicar checkout». Respuesta: `{ ok, status: 'draft', color, live }`. Errores: 401 (token), 404 `offer_not_found` y 422 `invalid_color`. El ejemplo del prompt dice `#RRGGBB`, que no es un color: un comando sin reemplazar se rechaza.

### La página de pago

Formulario propio con Stripe Express Checkout Element, Payment Element y Checkout Sessions (`ui_mode: elements`). Todos los checkouts se alinean con el principal: la oferta de salida (`/oferta`), el reintento de un pago y la poscompra usan el mismo formulario (`SessionPayment` en `src/storefront/CheckoutPayment.jsx`), con pago exprés arriba, solo el email y Tarjeta como primera pestaña. El [QA de los checkouts alineados](docs/qa-checkouts-alineados.md) lista los casos a ejecutar después de publicar. En escritorio el resumen está a la derecha. En móvil se abre desde la ficha del producto y los bonos quedan plegados al entrar. Ateneo pide solo el email y sugiere hasta tres dominios. Conserva el nombre si ya llegó del quiz o de una compra recuperada. Stripe puede pedir datos adicionales según el método y el país. El formulario de pago abre siempre en Tarjeta, en todos los checkouts: Stripe muestra la primera pestaña de `paymentMethodOrder` y una billetera en ese lugar oculta los campos de tarjeta. Apple Pay y Google Pay quedan detrás como respaldo. Los datos de tarjeta nunca pasan por la app.

- Cada checkout ofrece Link, Apple Pay y Google Pay arriba del formulario cuando Stripe detecta opciones compatibles: sobre el campo de email en el principal, la oferta de salida y el reintento, y sobre «Medio de pago» en la poscompra, que no pide contacto. En móvil se muestran hasta dos botones en filas separadas. En escritorio comparten una fila. Google Pay se ofrece siempre que el navegador lo soporte (`googlePay: 'always'`): con `auto`, Stripe lo dejaba fuera en Android y la billetera aparecía como pestaña del formulario de tarjeta. Revisar [los métodos activos y el registro de cada dominio](https://docs.stripe.com/payments/checkout/express-checkout-element) por separado en pruebas y producción. La vista previa solo simula la ubicación del pago exprés. Si no hay opciones, no se reserva espacio.
- Para el pago exprés se usa el email del formulario o, si está vacío, el que entrega la billetera. Antes de confirmar la compra principal o la de `/oferta`, con tarjeta o con billetera, el navegador guarda ese destinatario en la transacción pendiente con el identificador del intento y la sesión. Si no puede guardarlo, no confirma el cobro. El webhook verificado usa el destinatario guardado aunque Link informe otro pagador. La poscompra hereda el email de la compra principal: no guarda destinatario y, si su sesión ya lo tiene, se confirma sin enviar otro, también con billetera. Los borradores no deciden la entrega. La tarjeta mantiene la recolección de domicilio en `if_required`.
- El servidor informa en `requireName` si la sesión de Stripe exige nombre. Pasa con una sesión abierta por un navegador que todavía corre el formulario anterior, que no envía `emailOnly`. En ese caso el formulario pide el nombre y no muestra el pago exprés, porque la billetera no puede aportarlo. `/oferta` trata como exigido un dato que el servidor no informa.
- Al tocar el botón de pago, lo que lo frena queda a la vista (`src/storefront/reveal.js`). Con el email vacío o mal escrito, la página se desplaza hasta el campo, le pone el foco y muestra debajo el mensaje del checkout en el idioma del mercado, en lugar del globo del navegador; el campo valida con la misma regla que se aplica antes de cobrar (`EMAIL_PATTERN`). Con un pago que Stripe no acepta (datos de tarjeta incompletos, rechazo), se desplaza hasta el aviso, que queda arriba con el formulario de la tarjeta debajo. Si eligió la pestaña de una billetera y no la completó, el aviso no repite el mensaje de Stripe, que pide los datos de una tarjeta: dice que no se pudo confirmar el pago y propone otra tarjeta u otro método. Vale para todos los checkouts.
- El botón de pago mantiene montados el indicador de carga y el texto en elementos separados. Los botones para agregar extras y aceptar descuentos antes y después de pagar también separan el texto de sus íconos. Si un traductor reemplaza el texto, React puede actualizar el importe y el estado de carga sin insertar el indicador delante de un nodo que ya desapareció.
- «Agrega a tu pedido» aparece entre el formulario de Stripe y el botón de pago. Con dos o más extras, el botón conjunto añade los que faltan en una única actualización sin descuento adicional. Indica la cantidad y el porcentaje de ahorro cuando lo hay, sin precios. Al completar la selección se oculta hasta que se quite un extra individual. El ahorro se calcula frente a referencias válidas, redondeadas por producto en la moneda local. Al cambiar los extras, el navegador usa `runServerUpdate` para que el servidor recalcule los productos, las entregas y el total. Si la sesión sigue vigente y se mantiene la moneda, el servidor actualiza esa misma sesión de Stripe. Así se conservan los campos de tarjeta. El pago queda bloqueado durante la actualización y, si falla, se puede reintentar.
- Cada cambio lleva una versión del carrito en los metadatos de Stripe. El webhook comprueba esa versión junto con el importe y la moneda antes de habilitar la entrega, incluso si dos selecciones cuestan lo mismo. Una diferencia de versión deja el pago en revisión y bloquea la entrega automática.
- Al abrir el checkout se crea una orden pendiente que se reutiliza al editar los extras. La venta se registra cuando llega el webhook válido. El servidor calcula los importes desde la tabla de precios del mercado.
- El formulario de Stripe usa el idioma del mercado, o inglés si Stripe no lo admite (`stripeLanguage`, `shared/languages.js`). Los reintentos conservan el idioma de la transacción.
- Al retomar una sesión vinculada, el servidor la consulta en Stripe por ID y comprueba que siga abierta y coincidan pedido, versión del carrito, moneda e importe. Esto permite retomar compras y post-compras abiertas antes de un cambio en los parámetros de creación.
- Al volver de una autorización externa a `/post-purchase`, la pestaña que inició el pago puede volver a mostrar el formulario con el mismo pedido, extras y sesión. El servidor exige la referencia del intento guardada en esa pestaña (en post-compra, la sesión del pedido principal pagado). Comprueba en Stripe que la sesión siga abierta e impaga y que su PaymentIntent esté en `requires_payment_method` con cero cobrado. Repite la verificación al pulsar «Pagar» y el navegador comprueba que siga siendo el mismo intento. Si falta alguna referencia, hay un pago en curso o Stripe no responde, se mantiene la espera del webhook. Este retorno nunca crea otra sesión ni cobra automáticamente.
- La franja «Pago seguro» y los extras muestran el mismo reloj desde 14:59 al abrir el checkout. Al llegar a cero ambos relojes se ocultan. El contador es independiente del vencimiento real de Stripe y de las promociones. El botón principal muestra «Accede ahora» sin precio. En medios diferidos indica «Pagar». El resumen conserva el total local y el acceso se habilita tras la confirmación del pago.
- Debajo del botón se muestran 6 personas comprando ahora (en el idioma del mercado). Los avisos opcionales son ejemplos integrados en el flujo. Ninguno genera visitas ni ventas. Ver [QA comparativo posterior a la publicación](docs/qa-checkout.md).
- El pop-up de salida puede abrirse al pulsar «Volver a la oferta», volver atrás en móvil o salir con el mouse. Comparten un límite de dos aperturas por pestaña y tienda (`exit-intent.js`). Desde el aviso se puede continuar al destino original. Con el aviso desactivado o el límite agotado, el enlace vuelve directamente.

**Descuento del principal.** Con el descuento activo y `backCheckout`, el pop-up de salida del checkout lleva a `/oferta`. La página es pública mientras dure la promoción. Presenta el producto principal, sus bonos, el video o la portada, el ahorro y el precio local. Los extras quedan fuera del descuento. Al aceptar se abre el formulario de pago con el resumen. Al rechazar aparece una segunda propuesta solo si mejora el importe en la moneda de cobro. Ver el pop-up no guarda ese nivel. Para conservarlo al volver desde un email hay que haber abierto el pago con ese descuento. `convex/lib/pricing.ts` determina el importe. La vista previa permite recorrer los estados sin abrir una sesión de Stripe.

**Post-compra.** Es otra orden (`parentOrderId`) con otro pago: no hay cobro de un clic. Reutiliza el email, el nombre y la moneda de la primera compra. El nombre, la descripción y la portada salen de la ficha del producto.

En **Precios** del mercado se puede cargar un precio tachado mayor al de venta para la post-compra. La oferta inicial, el resumen de pago y los emails lo muestran si la diferencia se conserva en la moneda del comprador. Al desbloquear un descuento, se tacha el precio de venta inicial, sobre el que se calcula el porcentaje.

Mientras el comprador pueda tomarla, la oferta es el contenido principal de `/post-purchase` (`src/storefront/PostPurchasePage.jsx`) y los accesos, el recibo y el soporte van al costado (en móvil, debajo, con «Ver todos tus accesos» arriba). Sin oferta, o cuando ya la compró, la página es la de los accesos. El recorrido (`post-purchase-funnel.js`):

1. Al terminar la animación se abre un modal con la oferta a precio completo (`PostPurchaseModal.jsx`). El encabezado muestra dos pasos numerados, compra confirmada y oferta especial, y destaca el nombre del producto. Si la portada está visible, también aparece en miniatura junto a la descripción, tanto debajo de la foto como del video. Si está activa la aclaración de cobro separado, el botón también indica que el pago es único y sin suscripción. En celulares en vertical, el detalle se desplaza por encima del precio y de los botones de compra y rechazo. El modal solicita reproducción automática con sonido. Si el navegador bloquea el audio, el reproductor de archivos intenta arrancar en silencio y ofrece activarlo con un toque. Al cerrar el modal, la portada o el video quedan en la página, con un acceso desde la ruleta. Para archivos que admiten adelantar o retroceder, el video queda pausado en la última posición. YouTube y Vimeo usan los controles de cada plataforma. El botón de la página abre el modal directo en el formulario de pago con un resumen breve del producto y su precio.
2. Al cerrarlo, con «No» o con la X, la página baja hasta la ruleta (`PostPurchaseWheel.jsx`), arriba de la oferta, si hay un descuento post-compra. Si llega por email sin haber iniciado el pago, ve la página con el mejor precio vigente o la invitación a girar. Si ya abrió el pago puede retomarlo en el formulario. Para cobrar hace falta su confirmación. La ruleta siempre cae en ese descuento, que es el número más alto de la rueda (`wheelSegments`, `shared/post-purchase.js`). A quien se va sin girarla, un modal le muestra la misma ruleta al regresar a la pestaña (una vez) o al salir con el mouse (dos).
3. Al girar, `post_purchase.spin` guarda el descuento en la compra (`orders.postSpunAt`). Mientras se muestra la ruleta, el botón de pago espera a que termine el giro. Al frenar aparecen el descuento, el precio anterior tachado y el botón con el nuevo importe. En la página la ruleta queda más chica, detenida en el premio, también al recargar y en cualquier dispositivo. En móvil, con un descuento, una barra fija repite precio y botón mientras el botón de la oferta no está a la vista.
4. El último descuento (`finalDownsell`: 10 puntos más, o 10% sin descuento configurado) se desbloquea a las 48 h de la compra principal si la secuencia y la opción siguen habilitadas (`orders.postFinalAt`), incluso si falla el envío.

El servidor dice qué precio tiene cada comprador (`unlockedStage`, `convex/lib/post_purchase.ts`) y rechaza cobrar un descuento que no desbloqueó.

**Entrega.** Los links se muestran en `/post-purchase?session_id=…` a partir del primer pago verificado y habilitado para entrega (`storefront.getDelivery`) y, con Resend configurado, también se envían por email. El comprador recibe los archivos del idioma del mercado donde compró. La página de la primera compra entrega también lo de la post-compra pagada. El navegador recuerda la sesión de la última compra (`storageKeys.lastPurchase`): `/post-purchase` sin parámetros lleva a ella. `/post-purchase?session_id=preview` muestra la página a un administrador, con la oferta y la ruleta, sin crear ninguna orden ni poder pagar. La tarjeta de soporte usa la conversación guardada en ese navegador, si hay una.

**Estados del cobro.** `pending` → `paid` (webhook firmado con monto y moneda iguales a la orden), `expired` (sesión abandonada), `failed` (un medio diferido como ACH o SEPA fue rechazado), `needs_review` (Stripe cobró un monto o moneda distinto a la orden, una segunda compra de la misma post-compra, o un pago de una orden que ya figuraba vencida o rechazada, incluso con el mismo identificador de pago que el rechazo: no se entregan links, el panel muestra lo cobrado y se avisa por email a `ADMIN_EMAILS`), `refunded` (reembolso total) y `lost` (saldo agotado por una disputa perdida).

### Actividad de pago en el panel

En **Cobros y entregas → Con actividad de pago** se ven los pedidos con registros de actividad entre los últimos 100 del mercado, incluidos los vencidos y los que quedaron sin contacto. La fecha del pedido corresponde a su creación. La actividad tiene su propia hora con segundos. El detalle del carrito en Recuperación de ventas muestra el mismo historial.

- En pedidos **pagados** se muestra el resultado y, si está disponible, la hora de confirmación del pago. El recuento usa los envíos registrados por el checkout. Excluye las validaciones y las interrupciones previas al envío. Si falta el envío final, el historial llegó al límite o hay más fallos de los que explica el historial, se omite la cantidad. Los reintentos y los fallos quedan en **Ver historial de pago**. Un pedido reembolsado se identifica como tal.
- **Datos incompletos** indica que la persona tocó Pagar con el nombre o correo pendientes de completar o corregir, o que el formulario de Stripe indicaba datos incompletos. **Validación de pago** indica que Stripe pidió revisar un campo. Son validaciones normales del formulario.
- **Intentó pagar** indica que el checkout llamó a `checkout.confirm()`. Si Stripe devuelve una validación reconocida, se corrige esa misma acción. La llamada por sí sola no certifica que el banco haya recibido el pago. **Envío interrumpido** señala un problema previo a la confirmación. Si el formulario de pago ya avisaba que faltaban datos, la acción queda como **Datos incompletos** aunque Stripe responda con un mensaje sin código que el checkout no reconoce. **Billetera sin completar** indica que tocó Pagar con la pestaña de Google Pay o Apple Pay elegida y Stripe respondió sin un pago, con un mensaje sin código: lo habitual es que haya cerrado la billetera (`walletUnfinished` en `src/lib/payment-validation.js`). No cuenta como intento de pago. **Intento sin confirmar** indica un error al confirmar que el checkout no pudo clasificar. El detalle se busca en Sentry.
- **Posible rechazo** procede del navegador. **Tarjeta rechazada** y **Pago rechazado** requieren un evento firmado `payment_intent.payment_failed` con evidencia de rechazo. Un fallo sin esa evidencia figura como **Intento fallido**. Verificá que el endpoint reciba ese evento. El estado del cobro se muestra aparte porque se puede reintentar y pagar el mismo pedido.
- Se mantienen las últimas 12 acciones del navegador y los últimos 12 fallos de Stripe por transacción, separados porque no comparten un identificador de envío. No se suman como intentos distintos. El navegador registra categorías sin valores de campos ni mensajes. Puede faltar información si se cierra la página o falla la conexión. **Sin actividad registrada** también abarca pedidos anteriores a la publicación del seguimiento. No se reconstruyen clics a partir del contacto ni del vencimiento.

### Alertas de fraude y disputas

El destino de Stripe debe enviar eventos completos a `/api/stripe/webhook` en cada entorno. La firma se comprueba en `convex/http.ts`. El evento se registra por ID y se programa su procesamiento. Un HTTP 200 confirma la recepción. La campanita muestra el resultado de la operación.

Los avisos de Radar y los casos resueltos usan un indicador neutro de lectura. El punto rojo se reserva para tareas pendientes o una pausa. Las consultas explican qué pidió el banco y muestran el importe que Ateneo devolvió, incluso después del cierre. Una disputa perdida solo se atribuye a la aceptación automática si Stripe confirmó la solicitud de cierre de Ateneo y se guardó `acceptedByAteneoAt`. Si solo consta el resultado, se informa quién ganó sin atribuir el motivo.

- `convex/disputes.ts` verifica con Stripe la cuenta, el entorno, el PaymentIntent, el pedido, el importe y la moneda. La poscompra se evalúa por separado. Las consultas y disputas formales **no tienen tope de importe**. El equivalente en USD se usa para informes.
- Si el evento llega antes de que Ateneo registre el pago, los datos del pedido pendiente sirven para programar nuevas verificaciones tras esperas de 2, 10, 30 y 90 segundos. Cada intento consulta de nuevo a Stripe y requiere la confirmación en Ateneo antes de mover dinero. Si el pedido no se logra verificar, las consultas y disputas pasan a revisión manual. Radar se mantiene informativo.
- `radar.early_fraud_warning.created` solo genera un aviso en la campanita, incluso si la alerta sigue activa. No inicia devoluciones, no marca fraude ni consume cupo.
- Una consulta bancaria en `warning_needs_response` devuelve el saldo pendiente en la moneda original. Solo estas devoluciones automáticas están sujetas al límite de tres por entorno en 24 horas móviles. Se reserva una plaza por cobro. Un error confirmado libera la plaza. Ante una respuesta incierta, se consulta Stripe por ID o por los metadatos de la reserva sin duplicar la devolución. Si la conciliación automática no da un resultado, el cupo permanece ocupado y se requiere revisión en Stripe.
- Al completar el tercero se activa la pausa persistente. El administrador puede reactivar desde la campanita. Se registra quién y cuándo. El límite móvil sigue vigente y los casos retenidos quedan para revisión. Los reintegros por garantía se tramitan manualmente y quedan fuera del límite.
- `charge.dispute.created`, `charge.dispute.updated` y `charge.dispute.closed` consultan el estado actual. Las disputas formales elegibles en `needs_response` se aceptan aun con la pausa activa. [Aceptar es irreversible](https://docs.stripe.com/api/disputes/close) y no emite un reembolso adicional. Si ya hay una devolución en curso se pide revisar la conciliación. Una pérdida confirmada se descuenta y una rectificación a favor repone el saldo correspondiente.
- `accessGrantedAt` preserva las entregas en la web, las apps y soporte. Los pagos anteriores todavía en estado `paid` adquieren la marca al ajustarse. No se habilitan por inferencia pedidos históricos ya reembolsados sin marca, retenidos o devueltos antes de recibir la confirmación. Los ajustes no ejecutan otra entrega ni un nuevo envío de compra.

Ver [comprobaciones de DEV](docs/qa-checkout.md#alertas-disputas-y-soporte-en-viper).

## Quiz

Hay un quiz por mercado: la fila de `landings` con `kind: 'quiz'` y el idioma de ese mercado. Se edita y se publica desde ese mercado (`/panel/tiendas/:storeId/quiz`; `convex/quizzes.ts`, `convex/lib/quiz_records.ts`). El quiz no forma parte de la traducción de «Idiomas».

- **Guardar y publicar.** `quizzes.save` guarda el borrador (`quizDraft`). `quizzes.publish` crea una copia inmutable en `quizPublications` y la muestra en la dirección de ese mercado; los demás mercados conservan el suyo. Despublicar bloquea sesiones nuevas y conserva las publicaciones, las respuestas y las compras.
- **Copia traducida al abrir un mercado.** Abrir un mercado en otro idioma crea su quiz como copia traducida del quiz del mercado original (`quizzes.createFromOriginal`): parte del quiz publicado del original o, si no tiene uno publicado, de su borrador. Se publica de inmediato solo si el original está publicado y todos los textos volvieron traducidos; si no, queda en borrador. Un texto cuya traducción vino sin sus marcadores, o que ya no entra donde va (un sello demasiado largo), queda como estaba y la copia queda en borrador. No se crea nada si el mercado original no tiene quiz o si el mercado ya tiene el suyo. El botón «Volver a crear desde el original» lo reemplaza, y solo publica la copia si el quiz de ese mercado ya estaba publicado. Después los dos son independientes: un cambio en el original no llega a la copia.
- **Recrear desde el original.** La pantalla del quiz de un mercado que no es el original tiene un botón para volver a crearlo desde el del original, traducido. Reemplaza el quiz de ese mercado y pide confirmación.
- **Textos fijos** (`shared/quiz-copy.js`, sección `quiz` de `shared/locales/`): botones por defecto, campos de contacto, etiquetas para lectores de pantalla y errores siguen el idioma del mercado. El quiz no guarda un idioma propio.
- **Precio.** La tarjeta de oferta muestra el precio del producto principal en ese mercado. El precio tachado puede escribirse en el quiz (`compareAtPrice`, en la moneda base); sin él se usa el de la tabla de precios.

### Editor

`src/panel/quiz/QuizEditor.jsx` y `QuizBuilder.jsx`: recorrido a la izquierda (ordenar, duplicar, ocultar y eliminar), edición de la pantalla en el centro y vista previa de teléfono a la derecha. Las reglas, saltos, cálculos y perfiles están en «Avanzado» (`QuizAdvanced.jsx`). No hace falta configurar fórmulas para tener un quiz funcional. La vista previa usa el motor en memoria y no crea sesiones, contactos ni órdenes.

**Generar con IA** (`convex/quiz_wizard.ts`): pregunta público, objetivo, cantidad de preguntas y tono; el servidor agrega el nombre y la descripción del producto principal. Devuelve portada, preguntas, intermedios, contacto, resultado y la página final. La acción no guarda ni publica: su salida pasa por la validación del motor y una respuesta inválida o un fallo del proveedor mantiene el borrador. No genera testimonios, estadísticas, descuentos ni fórmulas de salud. Requiere `ANTHROPIC_API_KEY`.

**Imágenes con IA** (`convex/quiz_images.ts`): después de los textos, el panel pide las imágenes de portada, preguntas, intermedios, resultado y página final a la Images API de OpenAI (`OPENAI_API_KEY`; modelo `OPENAI_IMAGE_MODEL`, por defecto `gpt-image-2.6-flare`; 1536×1024, calidad media, JPEG). Se guardan en Convex Storage. Si alguna falla, se conserva la propuesta y se pueden reintentar solo las pendientes. No genera imágenes por opción de respuesta.

Las imágenes del quiz se suben como archivos (JPG, PNG, WebP, GIF o AVIF de hasta 5 MB, solo administradores; `quizzes.imageUploadUrl` / `quizzes.imageUrl`). Una imagen inválida se borra y se devuelve el error sin lanzarlo, porque lanzarlo revertiría el borrado.

### Motor

`shared/quiz.js` tiene los tipos, la plantilla, las reglas, las fórmulas, la validación y la navegación, compartidos por el panel, el servidor y el reproductor (`src/storefront/Quiz.jsx`, `QuizStep.jsx`, `QuizResult.jsx`).

- **Pantallas** (`STEP_TYPES`): portada, una respuesta, varias respuestas, texto, número, medidas con unidades, fecha, explicación, contacto, resumen, transición y «analizando» (`loading`, que avanza sola y se saltea al volver atrás). Las opciones pueden tener imagen, ícono, descripción y puntuación.
- **Feedback por paso** (`feedbackFor`): en preguntas de una respuesta, cada opción puede tener un mensaje con tono (`good`, `warn`, `bad`, `info`); en pasos numéricos, rangos «desde / hasta» que se evalúan mientras la persona escribe.
- **Reglas.** Cada pantalla, opción, cálculo, resultado y bloque tiene un ID estable. Las condiciones usan todas/cualquiera con comparaciones de igualdad, diferencia, selección, rango o respuesta presente. Los saltos solo van hacia adelante. Los resultados requieren exactamente un perfil predeterminado.
- **Fórmulas.** Son árboles de expresiones, no JavaScript: constantes, referencias, condiciones, suma, resta, multiplicación, división, potencias, mínimo, máximo, redondeo y diferencia de fechas. Datos faltantes, división por cero y resultados no finitos dan `null`, sin sustituirlos por cero.
- **Textos.** Pueden insertar `{{answer:ID}}`, `{{score:ID}}`, `{{calc:ID}}` y campos de contacto. `*texto*` resalta en los títulos.
- **Página final.** Bloques (`BLOCK_TYPES`) de comparación «ahora / con tu plan» (`nowAfter`), indicador con escala (`gauge`), recomendaciones (`stats`), resumen de respuestas (`planSummary`), objetivos (`goals`), «qué vas a recibir» (`features`), calificación (`rating`), antes/después, video, oferta, testimonios, garantía, promoción y FAQ, además de texto, imagen y gráficos de líneas o barras. Se reordenan y se ocultan. El botón lleva a `/checkout` con el nombre y el email del quiz precargados. El resultado nunca modifica productos ni precios.

### Sesiones y contactos

- El navegador guarda solo un token opaco en `sessionStorage`, separado por tienda; las respuestas están en Convex (`quizSessions`). El servidor guarda el hash SHA-256 del token y lo verifica en cada lectura y escritura pública. Un ID de sesión no autoriza acceso. Recargar la pestaña recupera el avance; cerrarla pierde el token.
- Cada avance se guarda antes de navegar; revisión y comando identifican la operación para evitar duplicados. Si el quiz se volvió a publicar desde que el visitante empezó, su sesión continúa en la versión vigente (`moveSession`).
- Las sesiones nuevas tienen un límite de ráfaga por tienda e IP (120 por minuto), con la IP representada por un hash con `ANALYTICS_IP_SECRET` o `BETTER_AUTH_SECRET`.
- La captura de nombre y email puede ser opcional, requerida o desactivada. El consentimiento de marketing es independiente y se guarda con decisión, fecha, texto y publicación.
- **Contactos y respuestas** (`/panel/tiendas/:storeId/contactos`, `quizzes.funnel`): cuántas personas iniciaron el quiz, llegaron a la página final y pasaron al checkout, y cuántas completaron cada pantalla de la última publicación. Las cifras son personas (ver «Analíticas»), no sesiones. Debajo, el historial de sesiones con sus respuestas, cálculos, perfil y compras vinculadas. Eliminar un registro borra respuestas y contacto y desvincula la sesión de sus órdenes, que conservan su historial.
- Respuestas, contactos y valores calculados no viajan en URLs, eventos de Meta Pixel ni metadatos de Stripe. Los emails comerciales pueden usar las respuestas pertinentes para personalizar el texto en el servidor.

## Landing custom

HTML armado afuera (por un agente) y subido tal cual. Hay una por mercado: la fila de `landings` con `kind: 'custom'` y el idioma de ese mercado. No se traduce: abrir un mercado en otro idioma no le da landing custom hasta que se suba la suya. Panel: **Mercado → Landings → Landing custom** (`/panel/tiendas/:storeId/custom`, `src/panel/market/CustomLandingPage.jsx`; `convex/custom_landings.ts`; contrato en `shared/custom-landing.js`).

**Subida.** Requiere `UPLOAD_TOKEN` en Convex. Al pulsar **Copiar prompt**, el panel pide el token vigente a `GET /api/auth/landings/upload-access` con la sesión del administrador y arma el prompt con los comandos completos.

- `POST /api/landings/assets`: sube un archivo (imagen, video) y devuelve `{ storageId, url }`; `url` va directo en el HTML. 401 sin token válido, 400 con el archivo vacío.
- `POST /api/landings/custom/<storeId>` (`CUSTOM_UPLOAD_PATH`): el agente envía la landing como archivo (`curl --data-binary @archivo.html`), así el HTML llega byte por byte. Guarda **solo el borrador** de ese mercado; cada subida reemplaza el anterior. Respuesta: `{ ok, status: 'draft', bytes, sha256, live, pending, hidden }`; `hidden` lista lo que ese mercado no muestra hoy por no tener precio tachado. Errores: 401, 404 `store_not_found`, 413 (más de 400 KB) y 422 `invalid_html` con `errors`.
- `GET /api/landings/custom/<storeId>`: devuelve el borrador como archivo. Con `?view=store`, la página que vería el comprador (`customStorePage`: mismo documento e iframe que la tienda, con sus precios). Errores: 401, 404 `store_not_found` y 404 `no_draft`. Las dos respuestas van como descarga.
- El token es de todo el despliegue: quien lo tiene puede leer y reemplazar el borrador custom de cualquier tienda y mandar el color del checkout de cualquier oferta, pero no publicar.

El panel sigue el borrador en vivo: el HTML subido aparece en el campo y en la vista previa. Pegar el HTML a mano sigue funcionando (`custom_landings.save`). Publicar es siempre una acción del administrador (`custom_landings.publish`). La landing custom no lleva color: el del checkout se define en la oferta.

**Prompts.** `customLandingPrompt` («Copiar prompt») le pide al agente exportar la landing que ya tiene a un único HTML sin tocar el diseño, aplicar las reglas con reemplazos puntuales, subir los archivos locales, subir la landing y después bajar la vista de tienda para compararla con el original. `customAdjustPrompt` («Copiar prompt de ajustes», visible cuando ya hay borrador) parte del borrador de la tienda: bajarlo, editar solo lo pedido, comprobar con `diff` y volver a subir. Los dos llevan las mismas reglas (`RULES`).

**Contrato del HTML.**

- Un fragmento, sin `<!doctype>`, `<html>`, `<head>` ni `<body>`, con sus `<style>`, `<script>` y `<link>` de fuentes adentro. Máximo 400 KB.
- Botones de compra: `<a href="/checkout">`. Tiene que haber al menos uno.
- Precios: `{{price}}`, `{{original_price}}`, `{{savings}}` (con símbolo) y `{{currency}}` (código ISO). Cualquier otro importe: `{{amount:17}}` o `{{amount:17.50}}`, en la moneda de la tienda. Todos se muestran en la moneda del visitante, los mismos que cobra el checkout. Un importe tipeado a mano queda como está.
- `data-if="has_discount"` en una frase que solo tiene sentido con descuento.
- **Validación** (`validateCustomHtml`, en el panel y en el servidor): rechaza una variable desconocida, la falta de un enlace a `/checkout`, el HTML vacío o de más de 400 KB y un botón de compra dentro de una parte que se borra sin descuento.
- **Sin descuento** (no hay precio de referencia mayor al de venta): se quita el elemento más interno que contiene `{{original_price}}` o `{{savings}}` y todo elemento `data-if="has_discount"`. El panel lista lo que queda oculto (`discountParts`).

**Render** (`src/storefront/CustomLanding.jsx`): el HTML se monta en un `<iframe sandbox>` con `srcdoc`. Sus scripts corren sin el origen de Ateneo (sin sesión ni cookies) y el CSS no se mezcla. Un script propio toma los clics: `/checkout` avisa con `postMessage` y la página abre el checkout con `origin: 'custom'`; `#id` hace scroll dentro de la página; cualquier otro enlace se abre en una pestaña nueva. Los precios se leen en cada visita (`storefront.getHome`): cambiarlos no requiere republicar.

**Imágenes.** La tienda y la vista previa respetan los atributos `loading` y `fetchpriority` del HTML. Si ninguna imagen tiene prioridad alta, se sugiere `fetchpriority="high"` para la primera imagen con `src` o `srcset` que admita esa prioridad. Las demás reciben `loading="lazy"` si no indican una carga propia ni tienen prioridad alta. Si hay un logo antes de la portada, marcá la portada con `fetchpriority="high"`. Esto se aplica al mostrar la página, sin modificar el archivo guardado.

**Datos.** El HTML vive en `customLandingHtml`, no en la fila de `landings`. La fila guarda `customDraftId` y `customPublicationId`: apuntan al mismo documento mientras no hay cambios por publicar, y el HTML publicado nunca se edita en su lugar.

## Traducción de la oferta

Lo que la oferta dice en su idioma original se muestra traducido en los mercados de otro idioma (`translations`, `convex/translations.ts`, `convex/lib/localize.ts`, `shared/localize.js`; el traductor es `convex/lib/translator.ts`). Hay una fila por oferta e idioma, con `texts[{ key, text, manual? }]` y `media[{ key, url }]`; `key` es el hash del texto o de la URL original. Lo que no tiene entrada se muestra como en el original y cuenta como pendiente.

**Qué cubre:**

- del checkout: los beneficios de la post-compra, el título del video y la marca;
- los textos del downsell (cartel y página `/oferta`);
- el nombre y la descripción de cada producto (se guardan en `products.texts`, con el original del que se tradujeron en `source`).

**Qué no cubre:** el quiz (cada mercado tiene el suyo), la landing custom (HTML por mercado), los textos fijos de las páginas (siguen el idioma del mercado), las portadas de los productos y los archivos de entrega (por idioma, los sube el vendedor) y la garantía, que las páginas de compra cuentan con el texto fijo de cada idioma y la cantidad de días.

- **Abrir un mercado.** El panel ejecuta `translations.translatePending` para el checkout, el downsell y las fichas de productos, y después `quizzes.createFromOriginal`. `openStore` programa además una comprobación de las fichas de productos por si la operación del panel se interrumpe.
- **Qué queda pendiente** (`pendingFor`): un texto del checkout, en edición o publicado, sin entrada en `translations`, y un producto cuyo nombre o descripción falta en ese idioma o se tradujo de un original que cambió después. Como la entrada se busca por el hash del original, reordenar ítems no pierde traducciones y un texto que cambió queda pendiente solo.
- **Textos por defecto.** Los que nadie reescribió no se traducen ni cuentan como pendientes: se guardan como su valor en inglés y cada mercado los muestra en su idioma (`moveContent`, `tieTexts`, `isDefaultText` en `shared/locales/index.js`).
- **Post-compra a medio traducir.** Si a un idioma le falta algún texto de los beneficios, ese mercado no muestra la lista; si falta el título del video, lo muestra sin título (`localizeContent`). Nunca se mezclan idiomas.
- **Productos.** Mientras una ficha se actualiza, `previousTexts` mantiene la última completa de cada mercado; nombre y descripción se aplican juntos. Un bono nuevo en un mercado que ya vende se suma cuando está traducido (`pendingBonusStores`).
- **Correcciones a mano** (`translations.saveText`): quedan marcadas `manual` y la traducción automática nunca las reemplaza. Tienen que conservar los marcadores entre llaves del original. Vaciar el campo las quita y el texto vuelve a pendiente.
- **Marcadores.** Una traducción que altera los marcadores, como `{nombre}`, se descarta. Una ficha de producto o un texto de la post-compra quedan pendientes; al abrir un mercado, los demás textos quedan como en el original.
- **Imágenes, videos y enlaces** (`translations.setMedia`): cada idioma puede tener su versión de un video o un enlace de la oferta, por ejemplo un video hablado o los términos legales. Vacío usa el original.
- **Pantalla Idiomas** (`/panel/ofertas/:offerId/idiomas`, `src/panel/offer/OfferLanguagesPage.jsx`): una pestaña por cada idioma en que la oferta vende además del original, con sus pendientes, «Traducir lo pendiente», la tabla original → traducción (filtros y búsqueda; se guarda al salir de cada campo) y los medios por idioma. El menú de la oferta muestra cuántos textos faltan.

La traducción usa la API de Claude con esfuerzo alto (`effort: 'high'` en `convex/lib/translator.ts`) y necesita `ANTHROPIC_API_KEY`. Sin ella, el mercado se abre igual y sus textos quedan pendientes.

## Idiomas de tienda y monedas de cobro

El quiz y sus resultados, el checkout, la oferta de descuento y la post-compra piden al navegador que conserve el idioma del mercado. `useStoreTranslation` aplica `translate="no"`, la clase `notranslate` y la metaetiqueta de Google al documento, incluidos los diálogos. Al salir de esas páginas restaura el estado anterior. La landing personalizada, el soporte y el panel mantienen su comportamiento habitual. Algunas extensiones pueden ignorar estas indicaciones.

**Idiomas.** Hay 42 idiomas en `shared/locales/`. El idioma se elige al crear la oferta o al abrir un mercado y no se cambia después. De él salen los textos fijos de las páginas, los avisos de compra, los emails, el soporte y los campos de Stripe. La [matriz de idiomas](docs/idiomas-y-monedas.md) detalla el idioma del formulario de Stripe de cada uno.

**Monedas.** Los precios se cargan en la moneda base, la de `src/config/businessData.json` (USD): no se elige al crear una oferta ni al abrir un mercado. A quien visita desde otro país se le muestra y se le cobra en su moneda, con un precio que calcula Ateneo. No se usa Adaptive Pricing de Stripe: la conversión es propia.

- El país sale de `https://api.country.is/`, pedido desde el navegador una vez por pestaña. Si falla o tarda más de 1,5 segundos, se le pregunta a `https://ipwho.is/` (`src/storefront/visitor-country.js`).
- La cotización sale de [Frankfurter](https://frankfurter.dev): tabla `fxRates`, renovada por `convex/crons.ts` todos los días a las 00:00 UTC (`npx convex run fx:refresh` para cargarla a mano).
- Cada precio es el de la tienda a esa cotización, **redondeado para abajo y sin decimales** (`shared/local-prices.js`, la misma regla en las páginas y en el servidor).
- Solo se cobra en las monedas que Stripe confirma para la cuenta. Con cualquier falla, o con cotizaciones de más de 7 días, se cobra en la moneda base.
- La orden queda en la moneda en que se pagó, con el precio en la moneda base y la cotización usada en `orders.base`.

Detalle y pasos de prueba en [idiomas y monedas](docs/idiomas-y-monedas.md).

## Panel

Solo entran los emails de `ADMIN_EMAILS`. El sidebar elige la oferta y lista sus mercados; dentro de un mercado, el encabezado muestra siempre su bandera y su idioma. Tocar un mercado abre sus analíticas (`marketEntryPath`), o la misma sección si ya estabas en una de otro mercado; el inicio del mercado es una sección más de su menú. Rutas en `src/panel/Panel.jsx`:

| Ruta | Pantalla |
| --- | --- |
| `/panel/ofertas`, `/panel/ofertas/nueva` | Lista de ofertas y alta de una oferta con su primer mercado (nombre, idioma y subdominio opcional) |
| `/panel/ofertas/:offerId` | Inicio y mercados: «Abrir un mercado» y lo que le falta a cada uno |
| `…/productos` | Productos por lugar, con el prompt para importarlos o sumarles un idioma; la ficha tiene una pestaña por idioma con portada, nombre, descripción y archivos |
| `…/checkout` | Checkout de la oferta |
| `…/idiomas` | Traducciones |
| `…/post-compra`, `…/downsell`, `…/configuracion` | Oferta post-compra, downsell, y nombre y Meta Pixel |
| `/panel/tiendas/:storeId` | Inicio del mercado: links públicos de landing, quiz y checkout, y el interruptor del checkout abierto solo |
| `…/precios`, `…/analiticas` | Tabla de precios y analíticas del mercado |
| `…/landings`, `…/quiz`, `…/custom` | Tarjetas del quiz y la landing custom (estado, link, editar, publicar, despublicar) y sus editores |
| `…/contactos`, `…/cobros`, `…/fallidos`, `…/soporte` | Contactos y respuestas del quiz, cobros y entregas, recuperación de ventas y soporte |
| `…/configuracion` | Dirección, estado y eliminar |
| `/panel/global`, `/panel/global/analiticas`, `/panel/global/recuperacion`, `/panel/idiomas` | Recursos globales, analíticas generales, recuperación de ventas e idiomas de tienda |

El menú de la oferta no tiene quiz ni landing: se entra a ellos desde cada mercado («Experiencia de compra»). El tema interno es oscuro por defecto, con selector; la preferencia del panel no cambia las páginas públicas.

## Emails, recuperación y soporte

**Emails de compra** (`convex/emails.ts` encola y envía, `convex/lib/email_templates.ts` tiene las plantillas, `convex/lib/resend.ts`): se encolan dentro de la misma mutación del webhook, así que solo salen si el pago quedó registrado. Usan `Idempotency-Key` por transacción, reintentan errores temporales (429, 5xx, red) hasta 5 veces y no se envían si la compra se reembolsó antes. Sus textos son fijos y salen en el idioma del mercado; su paleta sale del color del checkout de la oferta (`purchaseTheme`, `shared/purchase-theme.js`). El aviso interno de cobro a revisar usa el color de `brandData.json` y no incluye accesos. El estado del envío se ve en «Cobros y entregas».

### Recuperación de ventas

`shared/email-calendar.js` define los plazos y las claves de paso. Las claves identifican los trabajos, los textos y los envíos históricos. Para ordenar los pasos, seguí el calendario.

| Flujo | Plazos desde el inicio indicado | Claves en ese orden |
| --- | --- | --- |
| Carritos, desde la apertura del pago | 40 min, 6 h, 24 h, 72 h y 7 días | 1, 4, 2, 5, 3 |
| Pago principal rechazado | 10 min desde el rechazo confirmado, en lugar del mensaje de 40 min | 1 |
| Post-compra, desde el pago principal confirmado | 12 h, 24 h, 48 h y 5 días | 3, 1, 2, 4 |
| Ayuda de post-compra, desde el inicio del pago adicional | 40 min, solo si venció o falló | 5 |

**Carritos.** `convex/recovery.ts` espera la confirmación de Stripe de que un intento con contacto venció o falló. Si el aviso llega tarde, solo considera el último paso vencido y los futuros, con 40 minutos de separación mínima. Pasado el día 7 omite toda la secuencia. La pausa de 14 días por persona y oferta es independiente. Un nuevo abandono en el mismo mercado puede actualizar el pedido de referencia sin reiniciar los plazos. Una compra en otro mercado de la oferta también frena los envíos. Otro checkout pendiente impide el envío.

**Rechazos de pago.** El formulario sugiere otra tarjeta o medio de pago ante un rechazo explícito. Para activar el email, suscribí el webhook de cada entorno a `payment_intent.payment_failed`. Las sesiones nuevas llevan el ID del pedido en `payment_intent_data[metadata][orderId]`. El servidor comprueba la firma, el rechazo, el pedido, la moneda y el importe. El intento sigue abierto y puede completarse normalmente. Un error de red, de validación o de autenticación sin rechazo no dispara esta ayuda.

Al iniciar una secuencia por rechazo, el paso 1 se programa a los 10 minutos de recibir el aviso. Para una sesión abierta se consulta en Stripe que siga impaga y que el intento todavía requiera otro medio de pago. Se vuelve a comprobar el contacto, la ausencia de compra y las preferencias de envío antes de cada intento. Si falla la consulta se reintenta. Un rechazo diferido confirmado por `checkout.session.async_payment_failed` también activa la ayuda. El mensaje usa texto fijo del mercado, un enlace para retomar el carrito y otro de soporte. No ofrece descuentos. Los demás pasos conservan sus plazos desde la apertura, omitiendo los ya vencidos o demasiado próximos a la ayuda. El vencimiento posterior de la sesión no duplica la secuencia. La ayuda del pago adicional sigue su propio calendario.

Si después del rechazo el comprador prueba un medio diferido, la ayuda queda suspendida mientras se procesa. Si ese pago también falla y la ayuda sigue sin enviarse, el paso 1 se reprograma para 10 minutos después del nuevo rechazo. Se conserva la secuencia original y se omiten los pasos comerciales demasiado próximos. Una ayuda ya enviada no se repite.

El checkout recupera el email y los extras disponibles. Si ya existía un nombre, lo conserva sin pedirlo de nuevo. Una sesión vencida requiere una nueva. El servidor valida el mercado, la disponibilidad del principal, la selección y los precios vigentes. A las 72 h y a los 7 días, si hay promoción, el email anuncia el descuento inicial y lleva a `/oferta`. Con la promoción apagada conserva el carrito. Si termina después del envío se explica el cambio al volver al checkout. Los pedidos que ya venían de `/oferta` retoman ese recorrido mientras siga disponible.

**Post-compra.** `convex/post_purchase_emails.ts` programa una secuencia por persona y oferta si el adicional está disponible y `popupOptions.postEmails` está activo. El comprador puede ver la propuesta o girar la ruleta sin activar la ayuda de pago. Ante un fallo o vencimiento confirmado del adicional se usa el contacto del pedido principal para ofrecer ayuda una sola vez por compra. Si hay otro intento abierto, se espera su resolución. Si el siguiente comercial vence en menos de una hora, se combinan en un único envío. Si acaba de salir uno, se difiere la ayuda hasta completar la hora. Este margen no desplaza el desbloqueo de las 48 h. La compra del adicional, el reembolso total de la madre o la retirada de la oferta detienen la promoción.

**Enlaces y baja.** Cada envío nuevo lleva una referencia opaca en el fragmento del enlace, válida durante 30 días desde la reserva. El navegador la retira de la dirección antes de iniciar los rastreadores. Tratá el enlace como privado. El de carrito permite consultar el contacto y la selección de ese intento hasta que se compra, sin acceso a entregas. El de post-compra incluye por separado la sesión de Stripe de la madre, necesaria para la entrega. El vencimiento de la referencia comercial no revoca esa compra. Ambos flujos ofrecen baja global por `/baja` con confirmación o por `List-Unsubscribe` con `POST /api/email/unsubscribe`.

Dos pestañas del mismo navegador pueden reutilizar el intento abierto al retomar el mismo enlace, mercado, nivel de precio y moneda. `src/storefront/return-attempt.js` comparte un marcador temporal con huella, identificador aleatorio y vencimiento. Con almacenamiento bloqueado pueden abrir intentos separados. Otro dispositivo recupera el carrito sin recibir la sesión de Stripe anterior ni necesitar el token del quiz. En post-compra el servidor reutiliza el pago abierto de la misma madre y nivel mientras siga vigente.

**Textos.** Al publicar una landing custom, `convex/custom_landings.ts` registra una referencia a la versión y prepara en segundo plano una ficha comercial (`landingBriefs`). Reutiliza el análisis si el texto, el idioma y el mercado coinciden. El pedido y los reintentos conservan la referencia a la ficha que corresponde a la visita, incluso si después se reemplaza el HTML. Sin ficha se usa la información del producto. `convex/lib/recovery_profile.ts` puede sumar respuestas del quiz publicado, el nombre del anuncio, país, moneda, productos e hitos de compra. El email del comprador y la tarjeta quedan fuera de la solicitud.

El mercado determina el idioma, la variante y el trato de ambos flujos, independientemente del país, la moneda o el idioma del anuncio. Se filtran los nombres de anuncio (`utm_content`) que solo contienen códigos o etiquetas comunes como «Video ganador V2». Si el nombre sugiere una motivación clara, Claude puede priorizar un beneficio documentado del producto ofrecido, sin citar el anuncio ni atribuirle datos personales al comprador. Por ejemplo, «Sin tiempo para entrenar» puede orientar el email hacia rutinas breves si el producto las incluye.

Los textos de la landing y del producto llegan a Claude con los caracteres con los que se escribieron (la puntuación ancha del japonés, por ejemplo) y las citas se comparan letra por letra con ese texto. Los filtros de datos privados (`convex/lib/commercial_text.ts`) leen además la forma normalizada, así que las letras y los dígitos de ancho completo no esconden un email, una tarjeta ni una instrucción. Un texto generado o una cita de la landing se descarta si nombra algo que le corresponde a la plantilla: gratis, garantías, descuentos, porcentajes, la ruleta, testimonios, curas, pagos rechazados o reembolsos. Las palabras de cada idioma están en `meta.claimTerms` de su archivo en `shared/locales/`. Se aplican las del idioma del mercado y las del inglés. El paso descartado sale con el texto fijo de ese idioma.

**Estado de la ficha comercial.** En Landings y en el editor de la landing custom se ve el estado de la ficha de la versión publicada. Si falla el análisis, la página sigue publicada y los emails usan los datos del producto. Cuando se conoce el motivo, el panel lo muestra. **Reintentar análisis** procesa la versión publicada sin tocar el borrador ni volver a publicar.

La campanita muestra el historial reciente de Stripe y mantiene visibles los casos que requieren revisión aunque estén leídos. El número cuenta consultas abiertas y el punto indica avisos. También aparece si hay análisis fallidos de landings publicadas, consultas de soporte abiertas o errores de envío de emails de recuperación. Las fichas listas se consultan en Landings y en el editor. Abrir el aviso lo marca como leído. Cada nueva publicación o reintento reemplaza el aviso anterior de ese mercado. Despublicar lo retira. Las fichas históricas procesadas con `backfillBriefs` se pueden consultar en Landings y no generan avisos retroactivos.

Las fichas listas quedan fuera de la consulta de la campanita, incluso cuando se reutiliza un análisis anterior. Para retirar las marcas de éxito de versiones anteriores, ejecutá una vez por entorno la mutación interna `custom_landings:clearReadyNotices` con `{}` después del despliegue. Recorre automáticamente lotes de 50, conserva los fallos y los análisis pendientes y no vuelve a llamar a la IA.

**Ver diagnóstico** muestra la hora del último fallo, el idioma del mercado, la cantidad de caracteres extraídos y si el texto se recortó al límite de 16.000 caracteres. Si Anthropic respondió con un error HTTP, muestra el código. Si todas las citas se descartaron, indica cuántas quedaron fuera por cada motivo. Se cuenta solo el primer motivo de cada descarte. Una respuesta sin citas y un idioma incorrecto se informan por separado.

En los logs de Convex, buscá `landingBrief.failed` y el ID de ficha del diagnóstico. La función puede terminar correctamente aunque la ficha quede en `failed`. Si faltó texto o la clave, el registro se genera en la publicación, el reintento o el procesamiento histórico. Cuando se ejecuta el análisis, `custom_landings:analyzeBrief` emite `landingBrief.started` y `custom_landings:finishBrief` registra los fallos de cada ficha que comparte ese análisis.

El último diagnóstico queda disponible en `landingBriefs.diagnostic` junto a `failure` hasta el próximo intento. Ni el diagnóstico ni estos logs incluyen HTML, citas, claves ni la respuesta cruda. El campo `text` se elimina al terminar el análisis. Para obtener detalle de un fallo anterior al cambio, usá **Reintentar análisis** en ese mercado. Ante un 401, revisá `ANTHROPIC_API_KEY` en el entorno de Convex afectado antes de reintentar.

La ficha prioriza citas breves del producto principal que expliquen su utilidad, lo que lo distingue y las dudas de compra. Claude (Opus con esfuerzo medio) prepara los cinco textos de carrito juntos, con alternativas para los pasos con promoción. Cada email tiene un objetivo propio, desde facilitar el regreso al pedido hasta responder una objeción o mostrar un uso concreto.

En post-compra, Claude adapta el argumento según si la persona ya vio la oferta o intentó pagar el adicional. Solo la descripción y los beneficios del adicional respaldan sus prestaciones. El paso condicional de ayuda lleva un mensaje breve para retomar el pago. Las fichas y textos ya generados se siguen reutilizando mientras coincidan los datos que les dieron origen.

**Precio del adicional en el email.** Al preparar cada envío, el servidor toma la misma etapa desbloqueada que la página de post-compra. Aplica el descuento en moneda base y usa la conversión y el redondeo del checkout para la moneda de la compra principal. Si no puede cobrar en esa moneda, muestra el importe en USD. El email muestra el precio vigente y, si hay un ahorro efectivo, el precio anterior tachado. El porcentaje solo aparece al desbloquear un descuento. Con un 25 % de ruleta y el descuento final habilitado, a las 48 h corresponde un 35 % sobre el precio original. El correo refleja el momento del envío. Al volver a la página pueden haber cambiado la cotización, el precio del mercado o la etapa desbloqueada.

El servidor controla precios, descuento, ruleta, ayuda, enlaces y baja. Los reintentos conservan el identificador, la copia y la clave de idempotencia, y vuelven a verificar la compra y la oferta. Ante un fallo de IA o una respuesta inválida se usa la plantilla localizada del paso. La acción interna `recovery:preview` recibe `storeId`, `email` y una clave `step` opcional. Puede consultar a Claude, pero no envía el mensaje ni genera un enlace de retorno.

### Cómo leer el informe

La generación de fichas y emails comerciales espera hasta cinco minutos por respuesta de Claude. Si falla la personalización, se usa la plantilla del mercado. Resend dispone de hasta dos minutos por intento para todos los emails. Los fallos temporales se reintentan con la misma clave de idempotencia.

En **Recursos globales → Recuperación de ventas** (`/panel/global/recuperacion`), el selector abre en «Todo Ateneo» y permite elegir una oferta para reunir solo sus mercados. **Próximos envíos** muestra de a cinco los emails de las secuencias iniciadas en el período. Primero aparecen los que están en curso y luego los programados por hora de envío o reintento en la zona del negocio. Cada fila abre el detalle con la secuencia elegida primero. La cuenta regresiva cambia en pantalla. Usá **Actualizar** para consultar de nuevo el estado de los envíos.

Cada persona cuenta una vez por email normalizado en cada etapa del flujo, incluso si aparece en varios mercados. Cada envío y cada cobro conservan su identidad. El detalle indica la oferta y el mercado de cada secuencia, clic y pago. Si falla la lectura de un mercado, el panel permite reintentar sin presentar totales parciales.

En **Recuperación de ventas** (`/panel/tiendas/:storeId/fallidos`), elegí Carritos o Post-compra y un período. `convex/recovery_report.ts` exige administración. La pantalla recorre todas las páginas antes de mostrar los totales. El resumen suma ingresos netos atribuidos y asistidos, permite abrir los cobros de cada grupo y compara el recuento de personas por etapa. En el detalle se ven los pasos, fechas, motivos, texto personalizado o de respaldo, clics y pagos. Los estados operativos corresponden a secuencias iniciadas en el período. **Ver pendientes** filtra las personas con emails programados o en curso. Al pulsar la cantidad de una tarjeta, la lista se limita a ese paso. Cada persona muestra el próximo envío o reintento del paso seleccionado, junto con su mercado. Al abrir el detalle, esa secuencia aparece primero. Las compras, bajas y devoluciones de la compra principal dejan de sumar envíos pendientes. La ayuda sin activar o combinada con otro email no suma un envío extra. La campana señala errores recientes de ambos flujos durante siete días.

- **Envíos y clics.** «Enviado» significa aceptado por Resend. No se miden entregas, aperturas ni rebotes. Consultar el destino no registra un clic. Se registra al mostrarse la página comercial, una vez por navegación. La visibilidad reduce el ruido de precargas sin garantizar intervención humana. La baja y el soporte quedan fuera. Tres visitas de la misma persona al mismo paso cuentan un clic único y la última puede renovar la atribución.
- **Crédito del email.** Cada transacción elegible guarda como máximo un `emailCredit`. En las 168 horas hasta `transactions.paidAt`, inclusive, prevalece el último clic válido (atribuida). Sin clic, cuenta el último envío aceptado (asistida). Sin ambos, es directa. Se exige el mismo mercado, flujo y email definitivo normalizado. El adicional requiere también la misma compra principal y se evalúa por separado. Ni las UTM ni `from=email` bastan. La campaña original sigue en `orders.attribution`.
- **Fechas y conversión.** Cada envío y clic figura en su fecha. El ingreso figura en la fecha de pago de la zona horaria del negocio aunque el email haya salido el mes anterior. La conversión mide qué proporción de los destinatarios únicos del período pagó en ese intervalo con crédito asignado a uno de esos envíos. Se calcula por flujo y por paso. Sin destinatarios queda sin dato.
- **USD netos.** El detalle conserva la moneda y el importe del cobro. `charge.refunded` informa lo devuelto acumulado. Se descuenta la proporción del equivalente original en USD, redondeada una vez. Las pérdidas por disputa se contabilizan por separado, con tope conjunto en el importe del cobro. Un ajuste total deja el pago en cero y fuera de la conversión. Se conservan los accesos otorgados. Sin equivalente se señala el faltante y se excluye de la suma. Se separan las operaciones de prueba y en revisión. Los cobros sin modo verificable tampoco suman.

### Soporte

Cada consulta del formulario público `/soporte` (`convex/contact_requests.ts`, `src/storefront/SupportPage.jsx`, `src/panel/sales/SupportInboxPage.jsx`) abre una conversación tipo chat, en vivo de los dos lados. El primer mensaje queda en `contactRequests` y los siguientes en `contactReplies`.

- **Acuse de recibo.** Cada nueva consulta recibe un aviso en el chat y, con Resend configurado, un email en el idioma del mercado que promete respuesta en menos de 24 horas. El envío usa una clave por consulta y hasta cinco intentos. No cita el formulario ni incluye enlaces privados. El acuse se registra en `contactRequests.acknowledgement`, mantiene la consulta abierta y no se repite al reabrir o agregar mensajes.

- **Acceso del comprador.** No tiene cuenta. Cada conversación tiene una clave `<id>.<HMAC del id>` derivada de `SUPPORT_CHAT_SECRET` (o `BETTER_AUTH_SECRET`); no se guarda ningún secreto en la base. El navegador la guarda en `localStorage` y cada email de respuesta la lleva en el botón (`/soporte?chat=<clave>`), así que se abre desde cualquier dispositivo. Cambiar el secreto invalida todas las claves.
- **Email de compra precargado.** `/soporte` manda la sesión de Stripe de la última compra que ese navegador mostró (`storageKeys.lastPurchase`, la misma que abre `/post-purchase`) y `contact_requests.purchaseEmail` devuelve el email del pedido si está cobrado y es de ese mercado. El formulario arranca con ese email y el comprador puede cambiarlo. Se pide una sola vez y aparte de los datos de la página: si la consulta falla, el formulario se muestra igual. Sin compra conocida usa el último email con el que escribió a soporte. Los enlaces a soporte de los emails no llevan la sesión: en un navegador que nunca abrió los accesos, el campo queda vacío.
- **Volver sin el email.** El chat avisa que la conversación queda guardada y ofrece «Guardar el enlace»: en un teléfono abre el menú de compartir, en escritorio lo copia y, si el navegador no permite ninguna de las dos, lo muestra para copiarlo a mano. Es el mismo enlace privado de los emails de respuesta, armado en el navegador con la clave que ya tiene (`chatLink`, `src/storefront/support-chat.js`): quien lo tenga puede leer la conversación, y la pantalla lo dice. El email de acuse sigue sin llevarlo.
- **Respuestas nuevas.** El navegador recuerda hasta qué respuesta mostró (`storageKeys.supportSeen`). Al volver, las respuestas de la tienda posteriores al último mensaje del comprador que todavía no se mostraron quedan bajo la marca «Respuesta nueva». Si llegan con la pestaña en segundo plano, el título de la pestaña las cuenta (`useNewReplies.js`). La marca vale por navegador: no se guarda en el servidor.
- **Entregables en el panel.** La primera consulta muestra los enlaces al costado del chat. En las demás se abren con «Entregables» o al responder. Solo un administrador puede consultar los archivos y enlaces de compras con acceso concedido a ese email en el mismo mercado, incluidas las postcompras. Cada enlace se puede abrir o copiar. El email del formulario no está verificado y los enlaces no se agregan al chat automáticamente.
- **Límites.** 5 mensajes del comprador cada 10 minutos y 30 por conversación. Un mensaje suyo reabre una conversación resuelta.
- **Respuestas** (`contact_requests.reply`, solo administradores): quedan en el chat y, con `RESEND_API_KEY` y `EMAIL_FROM`, también se envían por email (`Idempotency-Key` por respuesta, hasta 5 intentos). Sin esas variables quedan «Solo en el chat». «Reintentar el email» reenvía solo el email de esa respuesta. No hay aviso por email al administrador: se ve en el panel y en el contador.
- Toda la página `/soporte` sigue el idioma del mercado; solo los mensajes que escribe cada uno quedan como se escribieron. El botón del email necesita `SITE_URL`.

## Carga de archivos

El panel sube imágenes, videos y entregables directamente a Convex Storage; no ofrece campos de URL para archivos. Los enlaces de navegación y legales siguen siendo direcciones web. `convex/media.ts` autoriza a los administradores a pedir la URL de subida y valida el archivo guardado antes de devolver su URL. `shared/media.js` centraliza formatos y límites: imágenes JPG, PNG, WebP, GIF o AVIF de hasta 5 MB; videos MP4, WebM u OGV de hasta 40 MB; entregables PDF, EPUB o ZIP de hasta 100 MB. El servidor rechaza y elimina subidas de tipo o tamaño no admitido.

Antes de subir, el panel reduce las fotos JPG y PNG y las convierte a WebP (`src/panel/media/compress-image.js`, con el lado mayor y la calidad de `shared/media.js`); en navegadores que no escriben WebP quedan en JPEG, salvo los PNG con transparencia.

**Archivos que un producto deja de usar.** Al guardar un producto, la portada o el entregable que el vendedor quitó o reemplazó se borra también del storage, y al quitar un producto, todos sus archivos (`releaseFiles` en `convex/lib/stored_files.ts`). Pasa al guardar y no al tocar «Quitar», para que cancelar el formulario no deje al producto apuntando a un archivo borrado. Convex borra por id y los productos guardan la dirección: la tabla `storedFiles` anota cada subida del panel (`media.finalize`) y de la importación. Un archivo se conserva, como antes, si la oferta ya tiene órdenes (sus emails enlazan portadas y archivos), si lo usa otro producto de la oferta, si aparece en el checkout, en un quiz o en una landing custom de la oferta (borrador o publicado), o si se subió antes de que existiera esa tabla. Un enlace escrito a mano nunca borra nada, aunque apunte al storage. En el resto del panel, reemplazar o quitar un archivo no borra nada.

## Analíticas

`/panel/tiendas/:storeId/analiticas` muestra primero el **balance histórico del mercado** en USD. Las tarjetas de ingresos netos, gasto publicitario, balance, ROAS y CPA usan los mismos cálculos que la fila del mercado en Analíticas generales. El balance equivale a la ganancia de esa fila. «Editar gasto» permite previsualizar el resultado antes de guardar y «Ver embudo y extras» abre el mismo detalle histórico. Debajo aparece «Audiencia en vivo». Junto al gráfico del período está «Actividad reciente», las últimas cinco órdenes del mercado en cualquier estado: es el mismo bloque del inicio del mercado (`src/panel/sales/RecentActivity.jsx`) y no depende del período. «Personas y compras» por sistema, dispositivo o navegador queda al final del informe.

**Visitas del período** abre en «Últimas 3 horas». Se pueden elegir las últimas 3 o 12 horas, hoy, 7 días, 30 días, todo el historial o un rango personalizado de hasta 366 días. Los períodos por horas y «Hoy» se actualizan cada minuto. Las tarjetas cuentan personas únicas en el mercado, en la landing o el quiz y en el checkout, además de ventas principales. El gráfico de actividad y el desglose por dispositivo cuentan también los pagos de postcompra. En «Embudo y anuncios», elegir una campaña filtra juntos el embudo y la tabla de atribución. Las ventanas de 3 y 12 horas se arman por hora de reloj: abren en la hora que contiene «hace 3 (o 12) horas» y su último tramo es la hora en curso. El período no modifica el balance histórico de arriba.

**Rentabilidad del período** abre el informe, debajo del selector, con las mismas diez cifras del balance del mercado: ingresos netos y ticket medio, gasto publicitario y clics, balance y margen, ROAS y ventas principales, CPA y CPA máximo. Usa el gasto importado de Meta (ver «Gasto importado de Meta»). Las ventas se cuentan hasta el momento de la consulta y el gasto es el de la última importación, cuya hora se muestra en el encabezado: lo gastado después de esa importación todavía no figura. Mide el mismo período que las tarjetas y los gráficos de visitas y pagos. «Últimas 3 horas» y «Últimas 12 horas» empiezan en la hora de reloj que contiene ese momento, porque Meta entrega el gasto por hora: a las 04:47, las últimas 3 horas van de 01:00 a 04:47, y el encabezado dice «Desde las 01:00». «Ver evolución de pagos, ingresos netos y gasto publicitario» suma el gasto por hora o por día.

**Personas, no visitas.** Analíticas y «Contactos y respuestas» muestran personas. Una persona es un `ipHash` distinto de la tienda: recargar, volver otro día o abrir el quiz en otro navegador no suma otra. Es una estimación basada en IP, no una identificación exacta. Cada persona cuenta una sola vez en el período, en el dispositivo y en el enlace de anuncio de su primera visita. Las vistas sin `ipHash` no cuentan como persona; si hay actividad sin ningún identificador, la pantalla muestra «—». La conversión es compras principales ÷ personas que vieron la landing. «Audiencia en vivo» cuenta sesiones abiertas, no personas: la presencia no guarda IP.

**Registro de visitas** (`pageViews`, `analytics:recordView`): un documento por vista con `storeId`, `page` (`landing` o `checkout`), `origin`, `day`, `ipHash`, `ip`, `eventId`, `deviceType`, `operatingSystem`, `browser` y, si vino de un anuncio, `attribution`. No guarda user agent, email ni referrer. Solo se registran visitas de tiendas activas con algo publicado; una vista de `landing` exige que el quiz o la landing custom de su origen esté publicado. La IP sale de `ctx.meta.getRequestMetadata()`, se normaliza y se convierte en HMAC-SHA256 con un contexto por tienda. La clave es `ANALYTICS_IP_SECRET` o, si falta, `BETTER_AUTH_SECRET`; cambiarla durante el historial cambia los códigos y puede contar dos veces a una misma IP. Se descartan ráfagas por encima de 120 vistas por tienda, IP y minuto. Los días usan `businessData.json.timeZone`.

**Una vista por navegador, tienda, página y día** (`src/storefront/visit-tracking.js`): `localStorage` guarda un UUID del navegador y una marca por tienda y página con `{ day, eventId, confirmed }`. El `eventId` es un SHA-256 determinista de navegador, tienda, página y fecha; el UUID no se envía al backend. Ante una respuesta perdida, el frontend reenvía el mismo evento y el índice `by_store_event` evita la segunda escritura. Web Locks coordina pestañas del mismo origen. Borrar el almacenamiento o cambiar de navegador reinicia esa identidad: no es una protección contra manipulación. El editor y las vistas previas no registran visitas.

**País de la compra.** `orders.country` guarda el código ISO del país del comprador (`MX`), el mismo que el navegador averigua para elegir la moneda (`src/storefront/visitor-country.js`). El servidor solo acepta códigos de países que existen y nunca frena una venta por esto; la post-compra repite el de la primera compra. Se ve en «Cobros y entregas» y en «Últimas ventas». Falta si no se pudo averiguar y en las compras anteriores a este dato.

**IP para ubicación.** `pageViews.ip`, `quizSessions.ip` y `orders.ip` guardan la IP normalizada tal como la vio Convex, para obtener ciudad o estado más adelante con un servicio todavía no elegido. No sale del servidor. Es un dato personal: conviene mencionarlo en la política de privacidad y definir cuánto se conserva.

**Dispositivos.** Cada visita y cada pedido nuevo pueden guardar `deviceType`, `operatingSystem` y `browser`. La clasificación ocurre en el navegador con `src/storefront/device-type.js`. Las campañas y los parámetros UTM no deciden el navegador. Los reintentos de un pedido conservan sus categorías. Una compra recuperada que abre otro pedido o una postcompra usa su propio dispositivo. Ventas y ventas recientes muestran etiquetas como «iPhone · Safari» o «Android · Facebook». Los datos históricos o ambiguos quedan como «Sin identificar» en cada dimensión faltante.

En «Personas y compras» se puede elegir Sistema, Dispositivo o Navegador. La primera visita por IP y mercado en el período determina el grupo de cada persona estimada. Una misma persona puede contar en dos mercados. Cada pedido principal pagado cuenta una vez en su fecha de pago, incluso con extras o descuentos. El porcentaje es la cantidad de compras principales del grupo dividida por todas las compras principales del mismo filtro, incluidas las de plataforma desconocida. Las postcompras se mantienen en pagos e ingresos. Sin compras principales se omite el porcentaje. Los informes por día, por hora y los detalles por oferta y global usan el mismo criterio.

**Compras.** Se cuentan órdenes y transacciones pagadas por `transactions.paidAt`, en la zona horaria de negocio; las post-compra cuentan como pagos separados. `OrderStatusBadge` comparte colores e íconos de estado entre las pantallas del panel.

**Audiencia en vivo.** Las páginas públicas envían una señal cada 15 segundos mientras la pestaña está visible (`storefront.heartbeat`). El panel cuenta una vez cada sesión con actividad en los últimos 45 segundos, por tienda o sumando todas. Las reparte según la página abierta: landing y quiz, checkout, downsell (`/oferta`) y página de gracias (`/post-purchase`, que incluye la oferta de post-compra).

**Analíticas generales** (`/panel/global/analiticas`) abre en **Por oferta**. Al seleccionar una oferta o pulsar «Actualizar», `analytics:offerBalance` lee por lotes los cobros históricos de sus mercados. Compara ventas principales, ingresos netos, gasto publicitario, ganancia, ROAS y CPA por mercado. El total agrega margen y ticket medio. «Últimas ventas» muestra hasta 20 pagos de la oferta por fecha de confirmación. «Ver mercado» abre las analíticas individuales. La consulta no procesa visitas ni guarda conversiones. En la misma lectura agrupa los ingresos netos y las ventas principales por fecha de pago. El gráfico permite alternar entre ambas series desde la primera venta o durante los últimos 30 días. Los historiales de más de 60 días se agrupan por mes. El selector del gráfico mantiene el balance histórico. Las barras del desglose comparan ingresos y gasto a la misma escala. Se puede ordenar por ganancia, ROAS, ventas o CPA.

**Detalle bajo demanda.** Abrir una fila pide a `analytics:offerDetail` solo el mercado o la oferta de esa fila. «Ver embudo y extras» solicita el conjunto. El detalle usa el corte del balance y queda disponible hasta actualizar o cambiar de oferta. Cuenta clics de Meta, personas únicas en landing o quiz, personas únicas en checkout y compras principales pagadas. Suma las personas de cada mercado por paso. El CTR y el CPM usan impresiones y clics cargados manualmente. Si una visita carece de identificador, la etapa queda parcial y se omiten las tasas y los costos que dependen de ella. Por ejemplo, si falta un identificador de checkout, se conserva la conversión de landing a compra.

**Ventas adicionales.** El ingreso neto en USD de cada pedido se reparte entre el producto principal y los extras según sus precios originales. Se redondea el importe conjunto de los extras y el resto queda en el principal. Este reparto es estimado. La postcompra aporta su propio pago neto. Las dos tasas de aceptación dividen por los pedidos principales pagados y cuentan cada pedido una vez por tipo de adicional.

**Todo Ateneo** carga el mismo balance histórico al abrir la pestaña o pulsar «Actualizar». Con `offerId: null`, `analytics:offerBalance` calcula el total y el gráfico de todos los mercados y agrupa las filas por oferta. Calcula cada indicador sobre los importes y recuentos de los mercados incluidos. Si faltan datos, marca el balance afectado y el total. «Ver oferta» abre la pestaña «Por oferta» con sus mercados. El embudo y los adicionales se pueden consultar para una oferta o para todo Ateneo. «Audiencia en vivo» y los últimos 20 pagos confirmados (`orders:recentSales`) se actualizan de forma independiente. El detalle de cada pago muestra el comprador, el país disponible y los productos.

**Meta de facturación.** En «Todo Ateneo», la barra rosa compara los ingresos históricos netos de devoluciones con una meta de USD 5.000. Al superar la meta, la barra queda llena y el porcentaje sigue creciendo. Si faltan importes en USD, el avance se marca como parcial o se omite cuando no hay ningún importe conocido.

**Gráficos** (`src/panel/analytics/AnalyticsCharts.jsx`, Recharts): timeline, barras por día y barras horizontales para comparar landing y checkout. Tooltips con valores exactos, escalas desde cero, días sin visitas incluidos y tabla diaria como alternativa accesible.

Los informes exigen `requireAdmin`. El servidor lee por lotes de hasta 100 pedidos, 1000 visitas o 250 registros de actividad según la consulta. El costo de lectura crece con las vistas del período. No hay purga automática ni datos retroactivos.

### Meta Ads

La tabla `adTotals` guarda los totales de Meta desde que empezó cada tienda, cargados a mano: una fila para toda la tienda (`campaign: ''`) y una por campaña, con `spend` (`{ amount, currency }`, en unidades menores), `impressions` y `clicks`. `ad_totals:list` y `ad_totals:save` exigen `requireAdmin`. `save` escribe la fila entera, borra una fila sin datos y rechaza el guardado si `updatedAt` cambió desde que se empezó a editar. Los costos y el ROAS toman el historial completo del mercado o de la campaña. El selector de Meta Ads permite consultar el balance histórico de una campaña usando su propio gasto. El CTR divide clics por impresiones, el CPC divide gasto por clics y el CPM mide el gasto por mil impresiones. «Personas por clic» baja cuando alguien hace clic varias veces.

**Importes en USD.** Las tarjetas, las series temporales, las campañas, la comparación y las ventas individuales de Analíticas usan ingresos netos al valor original en USD. El CPA divide el gasto por compras principales. El ticket medio y el CPA máximo dividen el ingreso neto por esas compras. El margen divide la ganancia por el ingreso neto.

**Cargar gastos.** En Analíticas generales → Por oferta, elegí la oferta y pulsá «Cargar gastos». Cada fila muestra el gasto acumulado de un mercado. Ingresá el nuevo total en USD. Un cero indica gasto nulo y borrar un importe en USD lo deja pendiente. Para conservar un gasto anterior en otra moneda, dejá el reemplazo vacío. «Guardar» actualiza los mercados editados en una única operación (`ad_totals:saveOfferSpend`) y recalcula el balance. Se mantienen los clics, las impresiones y las campañas. Si cambió alguna fila editada en otra sesión, se cancela toda la operación. Actualizá el balance antes de reintentar.

**ROAS histórico.** Oferta, mercado y campaña dividen ingresos netos por gasto publicitario en USD. Cada campaña usa sus ventas atribuidas y su propio gasto. Cada mercado incluye todas sus ventas y toma únicamente el gasto de «Todo el mercado». La oferta suma ingresos y gastos de los mercados antes de dividir. El editor individual del mercado muestra una vista previa local al editar el gasto.

- Cada cobro confirmado, incluidas las postcompras, aporta el importe en USD o el valor original del pedido (`base.amount`) para otras monedas. Se descuentan las devoluciones acumuladas y las pérdidas confirmadas por disputa, con un solo redondeo. Los cobros totalmente reembolsados no aportan ingresos.
- El panel y el servidor solo aceptan gastos nuevos en USD. Un gasto histórico en otra moneda se convierte al consultar con la última cotización disponible de `fxRates`. Omitir `spend` al guardar clics o impresiones conserva el importe y la moneda anteriores. Enviar `null` lo borra. La ganancia descuenta publicidad, antes de comisiones y otros costos.
- Si falta el gasto, su cotización o el valor original de una venta, se identifican los datos pendientes y se omiten ganancia y ROAS en los balances afectados. Si se conoce solo parte de los ingresos, se muestra ese subtotal como parcial. Si todos los pagos carecen de valor en USD, el importe queda pendiente. Un gasto de cero permite calcular la ganancia y deja el ROAS sin definir.

### Gasto importado de Meta

`convex/ad_spend.ts` importa el gasto, las impresiones y los clics en el enlace desde la API de anuncios de Meta, por campaña y por hora, y decide a qué mercado pertenece cada campaña. Solo lee: el token tiene `ads_read`.

**Configuración.** `META_ADS_TOKENS` es un JSON con una etiqueta por portafolio comercial y su token de usuario del sistema: `{"principal":"EAA…"}`. Las cuentas publicitarias no se listan: cada sincronización le pide a Meta las que ve cada token (`adAccounts`). Una cuenta que no está en la moneda base no es de Ateneo y nunca se importa. El token solo viaja en la consulta: no se registran direcciones ni el enlace de «página siguiente» de Meta, y los errores guardados lo reemplazan por `[token]`.

**Qué se guarda.** `adSpend` tiene una fila por campaña y hora de reloj de la cuenta, con el instante exacto en que empieza, así cada hora cae en el día correcto de Ateneo aunque la cuenta esté en otra zona horaria. Meta conserva las horas 13 meses; lo anterior se importa por día de la cuenta (`span: 'day'`). `adSpendDays` es la misma suma por campaña y día de Ateneo, escrita en la misma mutación: los informes por día leen de ahí. `adCampaigns` guarda cada campaña con sus totales acumulados y su mercado. Los importes están en centavos de USD.

**Cuándo se importa.** Un cron cada 30 minutos (`SPEND_SYNC_MINUTES` en `shared/analytics.js`), a los minutos 0 y 30, trae hoy y ayer, y otro diario, a la 01:15 UTC, los últimos 28 días (`SPEND_SETTLED_DAYS`), que es hasta donde Meta corrige cifras. Corren a minutos fijos para que nunca coincidan. Si una cuenta pasó más tiempo que eso sin una sincronización buena, se importa desde el día de la última, así no queda ningún día sin traer. Los dos solo actúan si el entorno tiene `META_ADS_AUTO_SYNC=true`, que se configura únicamente en producción; en los demás entornos se sincroniza con «Sincronizar ahora». Una importación reemplaza días completos de la cuenta, así que repetirla no duplica nada. La primera vez que aparece una cuenta, su carga inicial retrocede de a una semana hasta su primer día con gasto y se reprograma sola.

**Página «Meta Ads».** Está en el espacio global (`/panel/global/meta-ads`, `src/panel/global/MetaAdsPage.jsx`) y reúne lo que no es de ningún mercado: el botón «Sincronizar ahora», el estado de las importaciones, cada cuenta publicitaria con su última importación buena, las campañas sin mercado, todas las que tienen mercado agrupadas por oferta y por mercado, con el acceso a la Configuración de cada uno, y las que no aplican. Las campañas sin mercado solo se mencionan en esta página: Analíticas generales no avisa nada sobre ellas, aunque su gasto sigue contando en el total de Ateneo. El estado de las importaciones es el actual, no un historial: la tabla `adRuns` guarda una fila por tipo de pasada, la de cada 30 minutos o manual y la diaria de 28 días, y cada pasada pisa la anterior de su tipo. De cada una se ve cuándo fue, si fue automática o manual, si salió bien, cuántas cuentas importó, cuántas consultas le hizo a Meta, el cupo que informó Meta y, si falló, qué respondió Meta. Una pasada automática que se saltea porque el portafolio descansa no pisa nada. Mientras la última pasada de cualquier tipo haya fallado o la sincronización esté en espera, el ítem «Meta Ads» del menú muestra un punto (`ad_spend:health`); dentro de una oferta, donde ese ítem no se ve, el punto aparece en «Recursos globales».

**Cuidado con los bloqueos de Meta.** Meta bloquea una app por poco, así que la importación pregunta lo mínimo. Las reglas están en `convex/ad_spend.ts` y `convex/lib/meta_ads.ts`:

- Una consulta por vez. Cada pasada son 7 con tres cuentas: la lista de cuentas y dos por cuenta.
- La pasada de un portafolio termina en la primera respuesta de Meta que no es un sí: no se pregunta nada más hasta la siguiente. Si falla la lista de cuentas, no se consulta ninguna cuenta y ninguna se da por perdida. La pasada siguiente empieza por las cuentas que no fallaron, así una cuenta con problemas no frena a las demás.
- Meta informa en cada respuesta cuánto del cupo de consultas va usado. Al llegar a la mitad (`USAGE_LIMIT`), la importación deja de preguntar en esa pasada.
- Un portafolio que Meta rechazó entero (falló la lista de cuentas, Meta pidió bajar el ritmo o el cupo pasó la mitad) descansa: la sincronización programada lo vuelve a consultar en la pasada siguiente la primera vez, y después espera el doble cada vez seguida, hasta 6 horas. Una respuesta buena termina el descanso. «Sincronizar ahora» y la corrida a mano consultan igual, porque son una decisión del vendedor. Mientras dura el descanso, la página «Meta Ads» avisa hasta cuándo.
- La carga inicial avanza de a una semana de una sola cuenta, con 30 segundos entre paso y paso (`BACKFILL_PACE_MS`). Cualquier falla la detiene, y la retoma una sincronización buena posterior, como mucho una vez por hora.

**Gasto sin identificar.** Cada día se compara la suma por campaña con el total de la cuenta. Una diferencia de hasta USD 4 por cuenta y por día se toma como ruido y se ignora (`UNIDENTIFIED_TOLERANCE` en `convex/ad_spend.ts`). Si es mayor, se guarda entera como una campaña «Gasto sin identificar» de esa cuenta. Las campañas archivadas y eliminadas se piden con su estado y se importan como cualquier otra.

**Mercado de cada campaña.** Lo elige el vendedor a mano (`ad_spend:assign`): nada se asigna ni se mueve solo, así que el gasto de un mercado es exactamente la suma de las campañas elegidas para él. Una campaña pertenece a un solo mercado. Se eligen en «Campañas de Meta de este mercado», en la Configuración del mercado: «Agregar campañas» abre la lista de las que todavía no tienen mercado, con un buscador por nombre o ID. Una campaña que ya está en otro mercado no se ofrece: se quita primero desde ese mercado. Las que no aplican tampoco. También se asignan desde la página global «Meta Ads», en «Campañas sin mercado». Una campaña aparece en la lista cuando ya gastó y pasó una sincronización. Una campaña sin mercado no es de ninguno, y eso no es un aviso: su gasto cuenta en Todo Ateneo y en ningún mercado, y ningún mercado la menciona. Si se elimina un mercado, sus campañas vuelven a quedar sin mercado.

**Campañas que no aplican.** En «Campañas sin mercado» de la página «Meta Ads», «No aplica» saca una campaña de todos los balances, también del total de Ateneo (`ad_spend:exclude`, `adCampaigns.excluded`). Sirve para campañas viejas o ajenas a lo que se mide. Si tenía mercado, lo pierde, y deja de ofrecerse en el selector de los mercados. Se sigue importando, así que «Volver a contar», en la lista «Campañas que no aplican», la trae de vuelta con todo su gasto. Asignarle un mercado también la vuelve a contar.

**Mercado sin campaña.** Un mercado que no tiene campañas de Meta deja su gasto pendiente, y con él el balance de su oferta y el de Todo Ateneo. Si no hace publicidad, en «Campañas de Meta de este mercado», en su Configuración, «Sin campaña» lo marca (`ad_spend:setNoCampaigns`, `stores.noCampaigns`): su gasto, sus clics y sus impresiones cuentan como cero en todos los balances, igual que un gasto importado, también sobre lo cargado a mano, que queda a la vista para comparar. Solo se puede marcar un mercado sin campañas. «Quitar marca» lo devuelve a pendiente o a lo cargado a mano, y agregarle una campaña le quita la marca sola. En «Cargar gastos» figura como «Sin campaña» y no se edita.

**Campañas con el mismo nombre.** En los informes de un mercado, sus campañas de Meta que comparten nombre se muestran como una fila, bajo el ID más bajo, con el gasto sumado.

**Cobertura.** La rentabilidad de un período pone las ventas hasta el momento contra el gasto que trajo la última importación. Entre una importación y la siguiente, al gasto le falta lo más reciente, así que el balance y el ROAS pueden verse algo mejores de lo real hasta la próxima pasada. La última sincronización buena puede tener hasta 120 minutos (`SPEND_STALE_MS` en `shared/analytics.js`), que son tres pasadas perdidas: una sincronización fallida deja el gasto como estaba. El gasto queda pendiente, y con él el balance, el margen, el ROAS y el CPA, cuando el mercado no tiene campañas asignadas ni está marcado «Sin campaña», cuando una cuenta donde tiene campañas pasó los 120 minutos sin sincronizar y el período termina después de su última importación, o cuando la carga inicial todavía no llegó al inicio del período.

**Cuentas.** Mientras dura la carga inicial de una cuenta nueva, todos los mercados avisan que el gasto está incompleto, porque todavía no se sabe cuáles tienen campañas ahí. Una cuenta que el token deja de ver se avisa en la página «Meta Ads» y en sus mercados, y cuenta como atrasada. Desde ese aviso se puede dar de baja («Esta cuenta ya no se usa»): queda cerrada en su última sincronización buena, deja de apagar balances y conserva lo importado. Si vuelve a verse, se reactiva a mano.

**Importado en lugar de manual.** Un mercado con campañas importadas usa su gasto, sus clics y sus impresiones en todos los balances: el del mercado, el de su oferta y Todo Ateneo. El total cargado a mano (`adTotals`) deja de contar y queda a la vista junto al importado, con la diferencia, para compararlos. Solo un mercado sin ninguna campaña importada, y sin la marca «Sin campaña», sigue usando lo cargado a mano, y solo ahí se puede editar. Lo mismo vale por campaña: las cargas manuales se guardaron con la clave por nombre y se emparejan al leer, primero por la clave de ID y después por la de nombre si ese nombre es de esa campaña. Todo Ateneo suma además el gasto de las campañas sin mercado. «Todo el historial» de un mercado cuenta el gasto de sus campañas desde su primer día, aunque sea anterior a la apertura del mercado; ese gasto no tiene día en el gráfico. El balance del mercado y la fila del mismo mercado en Analíticas generales miden lo mismo: los ingresos hasta el momento de la consulta y el gasto de la última importación. Como el reemplazo es inmediato, un mercado al que le falta elegir alguna de sus campañas muestra menos gasto del real y no lo avisa: qué campañas tiene se ve en «Campañas de Meta de este mercado», y las que no tienen mercado, en la página «Meta Ads».

### Atribución de campañas (UTM)

Los anuncios de Meta usan esta plantilla de parámetros de URL:

```
?utm_source={{site_source_name}}&utm_medium={{adset.name}}&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{placement}}&campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}
```

`shared/attribution.js` define los ocho campos (`source`, `medium`, `campaign`, `content`, `term`, `campaignId`, `adsetId`, `adId`), su limpieza y el agrupado del informe. Cada valor se recorta a 150 caracteres; los IDs solo admiten letras, números, `_`, `.` y `-`; se descartan los marcadores sin reemplazar y cualquier otro parámetro (tampoco se guarda `fbclid`). La limpieza corre en el navegador y otra vez en el servidor.

- **Navegador** (`src/storefront/attribution.js`): lee los parámetros en cualquier ruta pública y los recuerda por tienda en `localStorage` durante 7 días. Gana el último enlace con parámetros.
- **Visitas**: `pageViews.attribution`. Si alguien entra por dos anuncios el mismo día, cuenta la primera.
- **Quiz**: `quizzes:start` guarda `quizSessions.attribution` al crear la sesión.
- **Pedidos**: `checkout:start` copia la campaña a `orders.attribution`. Si el navegador no la envía, un pedido del quiz usa la de su sesión. La post-compra repite la del pedido principal.
- **Stripe**: la campaña viaja como metadata de la sesión y del pago, armada siempre desde el pedido guardado.
- **Panel**: «Campañas y anuncios» abre agrupado por anuncio y permite agrupar por campaña, conjunto, ubicación o fuente, filtrar por campaña y ordenar por columna (`groupSources`, `filterByCampaign`, `sortSources`, `topSource`). Los anuncios se distinguen por ID y se muestran por nombre. «Sin campaña» reúne accesos directos. El informe da prioridad a los enlaces con compras al ocupar los 5000 lugares disponibles. Los enlaces adicionales se agrupan en «Otros enlaces». El ROAS histórico conserva la atribución por campaña de todos los pagos.

**Nombre e ID de una misma campaña.** Los anuncios anteriores a esta plantilla solo llevaban nombres, así que las visitas y pedidos viejos tienen `campaign` sin `campaignId`. Para que una campaña no aparezca partida en dos filas, `groupSources`, `campaignKey` y `filterByCampaign` reciben un mapa nombre → ID (`campaignAliases`) con las campañas de Meta elegidas para el mercado: dentro de ese mercado, las visitas que solo traen el nombre de una de ellas son suyas, y los ID de las campañas que comparten nombre se muestran como una. Esas filas se suman a la campaña en «Campañas y anuncios», en el filtro de campaña y en su rentabilidad. Un nombre que no es el de ninguna campaña del mercado queda en su propia fila; pasa con una campaña renombrada en Meta, cuyo enlace conserva el nombre viejo. Los conjuntos y anuncios no se importan: al agrupar por ellos, las filas viejas y las nuevas quedan separadas dentro de su campaña.

### Meta Pixel

Una oferta admite hasta 5 píxeles (`MAX_PIXELS`, `shared/pixels.js`) para todos sus mercados. Se cargan en Configuración (`offers.tracking.metaPixelIds`). El servidor descarta vacíos y repetidos y rechaza IDs no numéricos.

El navegador envía cada evento con `trackSingle` y el mismo `eventID` para todos los píxeles de la oferta (`src/lib/pixel.js`).

- `PageView` se envía una vez por pantalla en la misma carga, incluida la entrada directa al checkout, la oferta con descuento y la entrega. El quiz cuenta como una sola pantalla.
- `ViewContent` corresponde a la landing, el resultado del quiz, la oferta con descuento o la oferta post-compra. Los eventos no incluyen las respuestas ni el perfil del comprador.
- `InitiateCheckout` se envía al abrir el checkout principal cuando se conoce la moneda. Aceptar un descuento, reintentar o cambiar extras en la misma página continúa el recorrido. Si se entra directamente al descuento, se registra al abrir el formulario. La post-compra tiene su propio inicio al aceptar la oferta.
- `AddPaymentInfo` se envía una vez por recorrido cuando Stripe marca el formulario de pago como completo y con datos. Eso no acredita un cobro. El píxel no recibe datos de tarjeta.
- `Purchase` solo se envía con el pago confirmado. El navegador reserva el envío por 60 segundos para evitar que dos pestañas lo hagan a la vez. Registra por separado los píxeles que aceptaron el evento. Si falla la carga del SDK o la llamada al píxel, reintenta una vez con el mismo ID. Al volver a abrir la entrega se pueden recuperar los envíos pendientes. La aceptación local del SDK no garantiza la recepción en Meta. El ID es un SHA-256 derivado de la transacción. La página retira `session_id` de la dirección antes de iniciar el píxel y lo conserva en el estado del historial para recargas. Los enlaces de Stripe y de email siguen funcionando.

Cada pedido nuevo guarda los píxeles de la oferta al abrir el checkout y cuáles tenían Conversions API habilitada. Para enviar `Purchase`, cada canal usa solo los píxeles que tenía al inicio y siguen configurados al momento del envío. Los pedidos anteriores a este cambio conservan el seguimiento del navegador y quedan fuera de Conversions API.

Los tres eventos de checkout incluyen el importe en unidades de la moneda del comprador y `purchase_type`. El valor `main` incluye los extras del primer pago y `upsell` identifica solo el segundo cobro. Para analizar adquisición, separá ambos tipos. Una compra principal no implica necesariamente un cliente nuevo.

### Conversions API de Meta

Por defecto solo funciona el píxel. La integración directa de Ateneo cubre `Purchase`. Antes de habilitarla, revisá qué otras conexiones envían eventos al mismo conjunto de datos y cómo gestionás el consentimiento. Otra conexión con IDs distintos puede duplicar las compras.

1. En desarrollo, usá un píxel de prueba y configurá en los secretos de Convex `META_CAPI_TOKENS` como objeto JSON que asocia cada ID de píxel con su token. No uses variables `VITE_`. Solo reciben compras los píxeles configurados tanto en la oferta como en ese objeto.
2. Para comprobar el envío en «Probar eventos», configurá `META_CAPI_TEST_CODE` en desarrollo. Abrí un checkout nuevo, pagá en modo de prueba y comprobá en Meta que navegador y servidor comparten `Purchase`, ID, importe y moneda. Repetí con una post-compra. El código de prueba no sustituye al uso de un conjunto de datos aislado.
3. En producción, dejá sin definir el código de prueba. Para desactivar el servidor, quitá el token del píxel. El navegador sigue funcionando.

El servidor usa la IP y el agente de usuario de la solicitud de checkout, las cookies `_fbp` y `_fbc` existentes si están disponibles y la URL de confirmación sin parámetros. Si las cookies aparecen después de crear la sesión de Stripe, el formulario vuelve a buscarlas durante los primeros segundos y al pagar. Solo completa valores faltantes mientras el pago está pendiente, sin demorar la confirmación en Stripe. El servidor omite el envío si falta el agente de usuario o no hay ningún identificador utilizable. No envía nombres, emails, respuestas, claves de entrega ni datos de tarjeta. El contexto de medición se quita de la transacción al salir de pendiente.

El webhook verificado de Stripe encola un envío por píxel al confirmar la compra, incluso si el visitante no vuelve. El envío se hace fuera del cobro. Los errores transitorios se reintentan tras 1, 5 y 30 minutos con el mismo ID. Para los píxeles que Meta ya confirmó, se omite la copia del navegador al reabrir la entrega después de 47 horas, con margen para la [ventana de deduplicación de 48 horas](https://developers.facebook.com/documentation/ads-commerce/conversions-api/deduplicate-pixel-and-server-events).

### Navegador de Instagram y Facebook en Android

La tienda y el iframe de la landing observan los errores que el navegador expone a JavaScript. Las interfaces nativas de Meta, `window.postMessage` y el canal de compra `parent.postMessage` permanecen intactos. Si el navegador informa `Error invoking postMessage: Java object is gone`, Sentry lo clasifica con `signal:webview-postmessage`. El monitoreo no cancela la excepción. Si la aplicación la consume internamente o cierra la vista antes de enviar el evento, puede faltar el registro.

Para verificar el aislamiento, ejecutar `pnpm test test/meta-webview.test.js test/optional-monitoring.test.js test/stale-build.test.js`. En un Android físico, abrir la landing desde Facebook o Instagram, probar el paso al checkout y volver atrás o cerrar el navegador interno. El fallo es intermitente.

### Microsoft Clarity

Grabaciones de sesión y mapas de calor del embudo público. El ID del proyecto está en `src/config/trackingData.json` (`clarityProjectId`); es público. Con el campo vacío, Clarity queda apagado.

- **Dónde arranca**: en `LandingRoutes` (`src/storefront/Storefront.jsx`): landing, `/quiz`, `/checkout` y `/oferta` de una tienda que existe. No arranca en `/post-purchase`, `/soporte`, el panel ni el acceso, ni fuera de builds de producción.
- **Última prioridad** (`src/lib/clarity.js`): espera el evento `load`, después 3 segundos y recién entonces el primer momento libre del navegador. El paquete se importa en ese momento, en un chunk aparte. Las visitas más cortas no se graban.
- **Etiquetas**: `store` (subdominio) y, si la visita vino de un anuncio, `campaign` y `ad`.
- No implementado: aviso de cookies y señal de consentimiento (`consentV2`), que Clarity exige para visitantes de Europa y Reino Unido.

### Sentry en el recorrido del comprador

`src/lib/sentry.js` escucha errores de la tienda pública desde el arranque. Carga `@sentry/react` en segundo plano o al primer error. El panel, el acceso, las vistas previas, soporte y el backend quedan fuera. Si se bloquea la descarga, la compra puede continuar. Mientras carga el SDK, la cola temporal guarda hasta diez eventos. Si se llena, un fallo bloqueante desplaza al diagnóstico más antiguo. Los bloqueantes se envían primero. En una ventana de cinco segundos se filtran repeticiones y se admiten hasta 20 bloqueantes y 10 diagnósticos por separado.

- Buscar por `market`, `stage`, `cause`, `source`, `priority`, `browser`, `operatingSystem` y `visibility`. Los fallos que bloquean el render, el quiz, el pago o la entrega llevan `priority=blocking`. Los rechazos bancarios normales no se reportan a Sentry. El error de WebView «Java object is gone» se clasifica como `webview-postmessage` o `landing-webview-postmessage` y tiene prioridad diagnóstica. Filtrar por `signal:webview-postmessage` para verlo en la tienda y en el iframe, incluso si aparece dentro de un fallo de pago ya capturado. Un fallo bloqueante conserva su causa y su prioridad. El mensaje por sí solo no permite atribuir la causa ni saber si hubo un pago.
- La landing personalizada agrega un listener al principio del documento público generado. Admite cinco mensajes `ateneo:landing-error` del iframe activo con categoría, mensaje, tipo y posición. El padre añade la versión publicada. El sandbox, el mensaje `ateneo:checkout`, el borrador y el HTML guardado se conservan. No hace falta republicar la landing.
- Buscar `signal:script-error` para los avisos genéricos `Script error.`. En `cause:javascript`, revisar `extra.storefrontActivity` de la página principal. En `cause:landing-script`, revisar también `extra.frameActivity`, capturado dentro del iframe antes de avisar al padre. Cada documento conserva en memoria hasta diez cambios de visibilidad y resultados de carga de scripts externos. Se adjuntan al error en orden cronológico. Por ejemplo, `-120ms load.meta` indica que un script de Meta terminó de cargar 120 ms antes de la captura y `-5ms hidden` que el documento pasó a segundo plano 5 ms antes. `error.external` indica que falló la carga de un script de proveedor desconocido. Estos datos no generan eventos por separado.
- Dentro de cada historial, `visibility` indica el estado al capturar y `source` clasifica el archivo que indicó el navegador para la excepción. Puede ser `unknown` si el navegador ocultó el origen. El historial usa categorías fijas y omite URLs, nombres de archivo e identificadores. Una carga cercana al error no identifica al responsable. Si el error ocurre durante la ejecución inicial de un script, su evento de carga puede llegar después.
- Filtrar por `cause:stripe-confirm`. El campo `stripe_step` distingue la actualización de Meta (`refresh_meta`), la preparación (`prepare`), el nombre (`update_name`) y la confirmación (`confirm`). Con `stripe_mode` se distingue una sesión de Stripe en vivo (`live`) de una de prueba (`test`) o sin dato (`unknown`). El modo y el recuento de usuarios de Sentry no confirman si hubo un cobro.
- `stripe_failure` distingue errores devueltos (`returned`) de excepciones (`thrown`). `stripe_type` y `stripe_code` conservan solo valores técnicos reconocidos. Un código ausente figura como `none` y uno desconocido como `unknown`. `signal:fetch-failed` identifica mensajes conocidos de fallo de red. `stripe_stack` indica si la traza es la original (`original`), la del punto de captura (`capture`) o si faltan posiciones (`none`).
- Buscar `signal:stripe-connection` para ver los errores de tipo `api_connection_error` y los mensajes reconocidos de conexión con el proveedor de pagos. Se agrupan por etapa, operación, modo y datos técnicos del fallo, independientemente del idioma y la traza de captura. Los fallos de red del navegador identificados como `signal:fetch-failed` conservan esa señal. Revisar ambas señales al investigar la conectividad.
- Las validaciones locales de nombre y correo y las validaciones habituales de tarjeta quedan fuera de Sentry. Si `checkout.confirm()` devuelve solo un mensaje, se descartan únicamente validaciones reconocidas por su texto completo en español, francés, inglés o portugués. Tanto el filtro como la clasificación de conexión se aplican al monitoreo y conservan el aviso que ve el comprador.
- Buscar `stripe_code:paymentFailed` para ver fallos sin código de rechazo bancario. Estos casos y las demás respuestas sin tipo ni código se registran como diagnósticos con su mensaje. Una diferencia de importe o moneda que impide pagar se registra como `cause:stripe-total`. Para investigar un evento, contrastar su hora y modo con los registros de Stripe.
- El campo `user.id` usa el UUID de presencia de la pestaña en ese mercado. «Usuarios afectados» estima sesiones de visita. Una misma persona puede tener varias. Si se bloquea el almacenamiento, el UUID solo dura mientras la página siga abierta.
- Una vez abierta la sesión de pago, buscar por `order_id` para identificar el pedido. Corresponde a `orders._id` en Convex y a `client_reference_id` y `metadata.orderId` en la sesión de Checkout de Stripe. La post-compra tiene un pedido propio. El contacto, si se guardó, está en `orders.buyer` en Convex. El identificador del pedido no separa las incidencias de Sentry.
- Cuando Stripe incluye una referencia de solicitud, buscar por `stripe_request_id:req_…` en Sentry para cruzarla con [el registro de solicitudes de Stripe](https://dashboard.stripe.com/logs). Se conserva solo el ID de `request_id` o de la ruta de `request_log_url`. Si el error de confirmación llega sin mensaje, el comprador ve el aviso de confirmación del idioma de su mercado.
- Para reconstruir un fallo de pago, copiar el valor de `payment_attempt` del evento y buscar `payment_attempt:<valor>` en Sentry. Cada envío del formulario genera un UUID, incluso al reintentar la misma orden. `payment_step` indica el último paso observado. La sección Breadcrumbs conserva las últimas 30 acciones de la pestaña en ese mercado, con la hora de cada una. Una respuesta tardía de Stripe conserva la etapa, el mercado, el pedido y el historial del intento que la originó, aunque el comprador ya haya iniciado otro.
- Filtrar por `payment_method:klarna` o `payment_method:card` junto con `browser` y `operatingSystem` para comparar intentos. La etiqueta corresponde al método seleccionado al enviar el formulario. Se omite si Payment Element no lo informó o el tipo está fuera de la lista permitida. El método no separa incidencias ni confirma el resultado del cobro.
- Si React falla al mostrar el error de Stripe, los eventos `stripe-confirm` y `render` comparten `payment_attempt` aunque Sentry los agrupe en incidencias distintas. En el evento de render, `payment_step` distingue una respuesta con error (`returned_error`) de una excepción (`thrown`). Al terminar de mostrar el aviso o registrar el fallo de render, el intento se cierra.
- Para `cause:render`, revisar el tipo y mensaje de la excepción, `component` y `extra.componentStack`. La compilación conserva los nombres de las funciones. Las trazas incluyen los archivos externos que el navegador identifica y sus posiciones. `translation_marker:true` indica que el documento tenía la clase `translated-ltr` o `translated-rtl`. Es una pista para reproducir el fallo. También se envían `language`, `browser_language` y `online`.
- Para investigar errores del DOM, buscar `cause:render dom_operation:insertBefore`. También se distinguen `removeChild`, `appendChild` y `replaceChild` si aparecen en el mensaje. Al enviar el pago, `pay_label_dom` registra si la etiqueta tenía texto simple (`plain`), elementos internos (`wrapped`) o estaba desconectada (`detached`). El dato acompaña a los errores del intento y por sí solo no identifica quién modificó la página.
- Se conserva el mensaje de la excepción hasta 4000 caracteres. Antes de agrupar o encolar un evento se filtran credenciales reconocibles (incluidas las de Basic, Bearer y Stripe), correos, números de tarjeta y parámetros de enlaces. Si el nombre de la excepción contiene una credencial, se usa `Error`. Si el primer componente queda oculto, se identifica el siguiente disponible en la traza de React. Se mantienen las referencias de pedido, intento y solicitud de Stripe. Un mensaje de terceros puede incluir otros datos. Se excluyen los valores de formularios, los objetos completos de Stripe, las cookies y los cuerpos de las solicitudes. Mantener activo el descarte de IP en Sentry. El servicio puede inferir ubicación aproximada al recibir una solicitud.

**Compilación y activación**

1. En local, configurar `VITE_SENTRY_DSN` en `.env.local`. El entorno por defecto es `development`. Para desactivar la captura, vaciar el DSN y recompilar.
2. En GitHub Actions, entorno `production`, definir la variable `VITE_SENTRY_DSN` del proyecto React para capturar errores. El workflow fija `VITE_SENTRY_ENVIRONMENT=production` y `SENTRY_RELEASE` al SHA del commit. Revisar las incidencias en Sentry. Para ver las que bloquean una compra, filtrar por `environment:production priority:blocking`.
3. Para ver el archivo y la línea originales en las trazas, agregar en el mismo entorno las variables `SENTRY_ORG=ateneo-z2` y `SENTRY_PROJECT=ateneo-learning` y el secreto `SENTRY_AUTH_TOKEN`. Vite sube los mapas a Sentry y los borra de la compilación. Si falta alguno de los tres valores, el DSN sigue habilitando la captura de errores sin mapas. `scripts/check-public-build.mjs` impide publicar si queda un archivo `.map` en `dist`. Publicar los validadores de Convex antes de servir el cliente nuevo. El esquema admite pedidos y visitas anteriores.

## Carga de las páginas públicas

- El panel y el acceso se cargan al abrir su ruta (`src/App.jsx`). Checkout, `/oferta` y `/post-purchase` viven en `src/storefront/CheckoutPages.jsx`; el quiz y la landing custom, en chunks propios.
- `index.html` pide `storefront:getHome` por HTTP mientras se descarga el bundle y `src/storefront/early-landing.js` entrega esa respuesta; la consulta en vivo la reemplaza al llegar y, si la petición falla, la página carga igual. La regla de subdominio del script de `index.html` repite la de `src/lib/site.js`: cambiarlas juntas.
- Una visita que abre en `/quiz` descarga el código del quiz junto con la app. Los gráficos del resultado viven en `src/storefront/QuizChart.jsx` y se descargan solo si el resultado tiene uno.

## Variables de configuración

La lista de todas las variables que lee el proyecto es `.env.example` (`test/env-example.test.js` falla si el código lee una que no está ahí). Esta tabla explica las de Convex que necesitan más que una línea, y la clave publicable de Stripe.

| Variable | Uso |
| --- | --- |
| `ADMIN_EMAILS` | Emails con acceso al panel, separados por coma. Cada email necesita una cuenta existente (ver `AUTH_SIGNUP_ENABLED`). |
| `ADMIN_ALLOWED_IPS` | IPs o rangos CIDR (IPv4 o IPv6) separados por coma que ven el login en la raíz del dominio. Desde cualquier otra IP la raíz queda en blanco y `/api/auth/sign-in/*` y `/api/auth/sign-up/*` responden 404. Las sesiones ya abiertas siguen funcionando. Sin definir, no hay restricción. Con IPv6 de direcciones temporales, agregá el prefijo `/64`. Las IPs rechazadas quedan en los logs de Convex. |
| `AUTH_SIGNUP_ENABLED` | Sin definir, el registro está cerrado. Para crear una cuenta, ponerla en `true`, llamar a `POST /api/auth/sign-up/email` y volver a borrarla. Mientras está en `true` el registro queda abierto a cualquiera y no verifica el correo. |
| `STRIPE_SECRET_KEY` | Clave de Stripe para iniciar pagos, leer cobros y alertas de Radar, consultar y crear reembolsos y consultar y aceptar disputas. |
| `STRIPE_WEBHOOK_SECRET` | Secreto del webhook `https://<deployment>.convex.site/api/stripe/webhook`, con los eventos `payment_intent.payment_failed`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `radar.early_fraud_warning.created`, `charge.dispute.created`, `charge.dispute.updated` y `charge.dispute.closed`. |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Clave publicable, en el entorno del build del frontend. |
| `ORDER_LOOKUP_API_KEY` | Clave para `POST /api/orders/paid-exists`. Se envía como `Authorization: Bearer <clave>` con body `{"offerId": "...", "email": "..."}` y responde `{"exists": true\|false}`: si la oferta tiene una orden con acceso concedido a ese email en cualquiera de sus tiendas. Lo usan los productos de tipo `app`; el ID de la oferta se ve en el formulario del producto. Sin la variable responde 503; con clave incorrecta, 401; con un body inválido, 400. |
| `UPLOAD_TOKEN` | Token de las subidas del agente: archivos y HTML de la landing custom, color del checkout e importación de productos. Sin él, esas rutas no aceptan nada. La landing y el color quedan en borrador; la importación crea los productos. |
| `RESEND_API_KEY` | Clave compartida por todos los envíos. Verificá en Resend cada subdominio de envío y comprobá que la clave tenga acceso a ambos si usás dos. Sin la clave o sin `EMAIL_FROM` no se envía nada y el panel lo indica. |
| `EMAIL_FROM` | Remitente de entregas, avisos de cobros a revisar y respuestas de soporte, por ejemplo `Mi Tienda <support@mail.midominio.com>`. La pantalla de entrega y su vista previa muestran el nombre y la dirección de este mismo remitente cuando hay envío configurado. Las portadas y los archivos usan `SITE_URL/api/media/<id>` y `SITE_URL/api/files/<id>` (`convex/lib/email_media.ts`). Mantené `SITE_URL` en el dominio público de la tienda configurado en Convex como dominio de HTTP Actions. `/api/media` solo devuelve imágenes y `/api/files` redirige al archivo guardado. |
| `EMAIL_MARKETING_FROM` | Remitente opcional de recuperación de carritos y ofertas de post-compra, incluida la ayuda para retomar el pago adicional. Ejemplo de remitente comercial `Mi Tienda <hello@news.midominio.com>`. Si falta o está vacío se usa `EMAIL_FROM`. |
| `PROMOTIONAL_EMAILS_PAUSED` | Opcional, en Convex. `cart` pausa carritos, `post` pausa post-compra y su ayuda, `all` pausa ambos. Al quitarla se reanudan los pasos futuros. |
| `EMAIL_REPLY_TO` | Opcional. Dirección para las respuestas del comprador a ambos remitentes. |
| `SUPPORT_CHAT_SECRET` | Opcional. Secreto de las claves del chat de soporte; si falta se usa `BETTER_AUTH_SECRET`. |
| `META_ADS_TOKENS` | Opcional. JSON con una etiqueta por portafolio comercial de Meta y su token de usuario del sistema con permiso `ads_read`: `{"principal":"EAA…"}`. Las cuentas publicitarias se descubren solas. Sin ella no se importa gasto y los balances usan lo cargado a mano. |
| `META_ADS_AUTO_SYNC` | `true` solo en producción: los crons importan el gasto cada 30 minutos. En los demás entornos se sincroniza a pedido, para no gastar el cupo de las mismas cuentas. |
| `ANALYTICS_IP_SECRET` | Opcional. Clave del hash de IP de analíticas y del quiz; si falta se usa `BETTER_AUTH_SECRET`. Conviene definirla antes de empezar a medir. |
| `DISCORD_SALE_BOT_URL` | Opcional. El título muestra la oferta, las banderas del mercado y del país del comprador y el precio base en USD. El bloque detalla el mercado, el país, el importe cobrado en su moneda, el dispositivo y el navegador cuando se conocen. Identifica pruebas y, si hay crédito de email, clase, flujo y paso. Omite los datos de contacto (`convex/discord.ts`). Solo en Convex. |
| `PUSHOVER_API_TOKEN`, `PUSHOVER_USER_KEY` | Opcional. Aviso de venta en una línea con la oferta, el mercado, el importe cobrado y el precio base si se pagó en otra moneda. Independiente de Discord. |
| `ANTHROPIC_API_KEY` | API de Claude para el asistente del quiz, las traducciones y los emails de recuperación. Sin ella el asistente avisa que no está habilitado, las traducciones quedan pendientes y la recuperación usa el texto fijo. |
| `ANTHROPIC_WORKSPACE_ID` | Opcional. ID del workspace de Claude (`wrkspc_…`). Obligatorio si la clave no está asociada a un workspace. |
| `ANTHROPIC_MODEL` | Opcional. Modelo del asistente del quiz; por defecto `claude-sonnet-5-5`. |
| `ANTHROPIC_TRANSLATION_MODEL` | Opcional. Modelo de las traducciones (checkout, productos y la copia del quiz); por defecto `claude-opus-5-5`. |
| `ANTHROPIC_RECOVERY_MODEL` | Opcional. Modelo de las fichas comerciales y de los emails de recuperación. Por defecto `claude-opus-5-5`. |
| `OPENAI_API_KEY`, `OPENAI_IMAGE_MODEL` | Solo para generar las imágenes del quiz. Sin la clave se conservan los textos y las imágenes quedan pendientes. |

Las llamadas a Claude pasan por `convex/lib/claude.ts` (`@anthropic-ai/sdk`): structured outputs con esquema JSON, streaming y hasta 64.000 tokens. Si un clasificador de seguridad rechaza la respuesta, la API reintenta en la misma llamada con un modelo de respaldo.

## Agregar un idioma de tienda

Un idioma de tienda es el que lee el comprador en el quiz, el checkout, `/oferta`, `/post-purchase`, `/soporte` y los emails. Cada uno es un archivo en `shared/locales/`, con las mismas secciones y claves que `en.js`; `shared/locales/index.js` los registra en `LOCALES` y de ahí sale todo lo demás. El panel sigue en español y no forma parte de este proceso.

**La forma corta:** en el panel, «Recursos globales → Idiomas» muestra el estado de cada idioma y arma el prompt para pegar en Claude Code con los datos del idioma nuevo. El prompt (`shared/locales/prompt.js`) se genera desde el código, así que siempre lista las secciones actuales.

**A mano**, es lo mismo que pide ese prompt:

1. **Crear `shared/locales/<código>.js`** copiando la estructura de `en.js`. En `meta`: `name` (en español), `flag`, `nativeName`, `locale` (BCP 47), `variant` (variante y trato al lector, como la lee el traductor), `translationNote` si el idioma tiene una regla que el traductor no puede adivinar, `claimTerms` (las palabras con las que ese idioma nombra lo que un email de venta generado no puede decir: gratis, garantía, descuento, por ciento, ruleta, testimonio, cura, pago rechazado y reembolso; un `*` al final marca una raíz y a los dos lados una parte de un compuesto) y `noticeRegion` (`code`, `label`, 12 nombres y 12 ciudades para los avisos de compra de ejemplo).
2. **Registrarlo en `LOCALES`** (`shared/locales/index.js`). No hay otra lista: el idioma aparece solo en el selector de idioma al crear una oferta o abrir un mercado, en la traducción de las ofertas, en los textos y archivos por idioma del producto, en la página «Idiomas» y en los validadores del servidor.
3. **Traducir todas las secciones.** Conservar los marcadores entre llaves. Si el idioma declina sustantivos, armar la frase para que el valor del marcador quede en nominativo; si el verbo lleva género, usar presente o un sustantivo; si el sustantivo cambia tras un número, poner la cantidad después de dos puntos. Lituano y polaco son los ejemplos. Si las letras se unen con una línea continua, como en hindi y bengalí, sumar el código a `JOINED_LETTERS` (`shared/languages.js`) y a la regla `:lang()` de `src/theme.css`: quitan el espacio entre letras y dan más alto a los títulos.
4. **Correr `pnpm test`.** `test/languages.test.js` nombra cada texto que falta, sobra o tiene marcadores distintos (la misma respuesta que muestra la página «Idiomas», de `shared/locales/status.js`).
5. **Comprobar Stripe.** Sumá el código a `STRIPE_CODES` en `shared/languages.js` solo si lo aceptan Checkout y Stripe.js. Los demás usan inglés en los campos de pago. Actualizá la matriz y las pruebas de esos campos.
6. **Probar una tienda** en ese idioma: abrí un mercado con ese idioma en una oferta de prueba y recorré quiz, checkout, pop-ups, `/oferta`, `/post-purchase` y `/soporte`. Los textos fijos tienen que salir en el idioma sin traducir nada; los que escribió el vendedor llegan con la traducción de la oferta.

**Al agregar textos del comprador** (una pantalla nueva, un aviso, un `aria-label`): van a la sección que corresponda de `en.js` y de cada idioma, nunca escritos en el JSX. `test/storefront-literals.test.js` falla si aparece un texto fijo en `src/storefront` o `src/templates`, y `test/languages.test.js` si falta en algún idioma. Una sección nueva suma su descripción a `SECTION_NOTES` en `shared/locales/prompt.js`.

**Cómo se atan los textos al idioma** (`shared/locales/index.js`): `defaultTexts(parte, idioma)` da los textos con los que nace cada parte del contenido; `tieTexts` aplica la regla al mostrar; `moveContent` pasa un contenido de un idioma a otro (lo usa el guardado del checkout); `isDefaultText` le dice a la traducción qué textos dejar afuera.

## Despliegue de recuperación de ventas

Primero probá en el proyecto de desarrollo. El mismo código activa los nuevos calendarios al publicarse. Los trabajos anteriores conservan sus identificadores y pueden llegar con el ritmo anterior. No hace falta reprogramarlos. El procesamiento de fichas comerciales es independiente de los envíos.

- **Desarrollo**. En `develop` revisá las [variables del entorno](#comandos-locales) y ejecutá `pnpm run deploy-no-commit` después de los controles 1 y 2. Confirmá que el destino sea `adorable-viper-776`, incluso con el prefijo `prod:` de la clave de desarrollo. Seguí los pasos 3 a 6 en ese proyecto.
- **Producción**. Una vez validado el recorrido, repetí los controles 1 y 2 en el proyecto de producción con las credenciales live correspondientes. Verificá el [environment de GitHub](.github/README.md). Al fusionar en `main`, esperá `Deploy OK` en **Actions → Deploy production**. Si falla la verificación, comprobá qué versión quedó publicada antes de reintentar. Repetí los pasos 3 a 5 en ese entorno y controlá los primeros eventos y cobros reales. El paso 6 se ejecuta en desarrollo.
- **Monitoreo**. Revisá los trabajos de Convex, las entregas aceptadas en Resend y los primeros webhooks de Stripe. En Recuperación de ventas, filtrá las secuencias iniciadas tras la publicación y comprobá el próximo envío en ambos flujos. Un pago del adicional se registra por separado del principal. Los pagos históricos sin modo live conocido quedan fuera de los ingresos.


1. Confirmá el proyecto y el destino de Convex, obtené un respaldo y validá `convex/schema.ts` con una copia representativa de los datos existentes. Ejecutá `pnpm test` y `pnpm build`. Si hay incompatibilidades, detené el despliegue para preparar la migración. Conservá las filas históricas y los trabajos programados. No regeneres secuencias, clics, créditos ni modos de cobro anteriores.
2. Comprobá que las claves de Stripe y el secreto de webhook correspondan al mismo entorno de prueba. Revisá los eventos de la tabla de variables, `SITE_URL`, el acceso de administración, Resend con remitente verificado y destinatarios controlados. Aislá los avisos externos y verificá la configuración de Claude antes de procesar fichas.
3. Una vez autorizado el despliegue, verificá la validación del esquema y esperá a que los índices estén listos en Convex antes de evaluar resultados. Contrastá con `convex/schema.ts` los índices de publicación y huella en `landingBriefs`, fechas por mercado en `orders` y `transactions`, y los de token, estado, fecha, secuencia o madre en ambas tablas de emails. En `emailClicks` comprobá `by_email_navigation`, `by_store_clicked` y `by_recipient_clicked`.
4. Desde el entorno verificado, ejecutá la mutación interna `custom_landings:backfillBriefs` con `{"cursor":null,"preview":true}`. Sumá `count` por página de cinco filas de `landings`. Mientras `isDone` sea falso, pasá `continueCursor` como `cursor` aunque el conteo de la página sea cero. Esta vista previa no escribe ni llama a Claude.
5. Con el procesamiento autorizado, repetí desde `{"cursor":null,"preview":false}`. Guardá el cursor de cada respuesta para retomar el lote si se corta. Se omiten fichas listas y pendientes. Verificá los trabajos de análisis y los estados `ready`, `pending` y `failed`. Repetí la vista previa tras procesarlos y reintentá los fallos corregidos con el mismo procedimiento. Las fichas se vinculan a las publicaciones vigentes sin asignarlas retroactivamente a compras.
6. Con datos de prueba comprobá carrito con extra, retorno, pago, abandono del adicional, ayuda y segundo pago. Verificá las entregas y que el panel separe los cobros de prueba de los ingresos. Antes de habilitar campañas reales, contrastá con las pruebas locales la deduplicación, las bajas, los créditos y el neto de las devoluciones.

**Ante duplicados o importes inconsistentes**, configurá en el backend de Convex `PROMOTIONAL_EMAILS_PAUSED` en `cart`, `post` o `all` según el alcance. La pausa afecta al flujo en todos los mercados y conserva pagos, webhooks, entregas y soporte. No retira mensajes ya aceptados o en tránsito. Comprobá el aviso en el informe y las omisiones por `promotions_paused`. Conciliá transacciones, devoluciones y envíos antes de quitar la variable. Los pasos omitidos quedan consumidos. No reprogrames el historial.

## Verificación y pendientes

`pnpm test` corre con `convex-test` y servicios simulados: las rutas HTTP de Better Auth, permisos del panel, cálculo de importes, idempotencia, webhook, emails, traducción, quiz, landing custom y checkout. `test/checkout-interaction.test.js` monta el formulario en React con `happy-dom` y simula Stripe para probar cambios rápidos, reintentos y dobles envíos. `test/checkout-extras.test.js` verifica la orden y las entregas en Convex. `test/recovery-journey.test.js` recorre la recuperación de ambas compras con landing, quiz, checkout directo, promoción activa e inactiva y pausa global. `test/api.js` es un proxy exclusivo de pruebas. `pnpm build` compila el frontend. `convex-test` no implementa el syscall de metadatos del pedido: esa fuente de IP se sustituye en las pruebas.

Estas pruebas no certifican un despliegue ni servicios reales. Pendiente:

- **Datos del esquema anterior.** La transición previa al modelo de ofertas y mercados no tenía migración. Verificá qué esquema contiene cada entorno antes de publicar. Las ampliaciones de recuperación admiten los registros del modelo de ofertas y mercados sin los campos nuevos.
- **Pantallas del panel.** Las de este modelo (checkout de la oferta, quiz y landing custom por mercado, apertura de mercados, configuración de la tienda) se verificaron con tests y build, no en un navegador.
- **Gasto importado de Meta.** Se probó contra la API real la lista de cuentas del token, el formato de las horas y que la suma por campaña coincide con el total de cada cuenta. En desarrollo se corrió la importación completa de las tres cuentas en USD, con su carga inicial, sin errores. Falta comparar el gasto importado con Ads Manager, confirmar con datos reales el margen de 30 minutos de la cobertura y confirmar que Meta envía los encabezados de cupo que la importación lee.
- **Servicios reales.** No hay registrado en este repositorio un pago contra Stripe real en otra moneda, ni la traducción y la copia del quiz contra la API real de Claude. Los pasos de prueba están en [idiomas y monedas](docs/idiomas-y-monedas.md).
- **Importación de productos.** Probada con tests y build. El pop-up del prompt se miró en el navegador, en móvil y escritorio, fuera del panel. Falta correr los dos prompts (primera carga e idioma nuevo) contra un entorno desplegado con una carpeta real: subir un PDF de más de 20 MB, comparar los productos con una oferta cargada a mano y confirmar que el archivo que se quita deja de responder.
- **Subdominios.** DNS y dominio en el hosting no están configurados ni verificados; la ruta `/l/<subdominio>` funciona sin eso.
- **Revisión nativa** de los textos de los idiomas agregados.
- **Privacidad.** Aviso de cookies y consentimiento para Clarity; política de conservación de las IP guardadas.
