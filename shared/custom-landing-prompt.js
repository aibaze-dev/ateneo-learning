import { CUSTOM_STORE_VIEW, CUSTOM_UPLOAD_PATH } from './custom-landing.js';

// The prompts the seller copies from the panel for the agent that built their landing: the
// contract of the HTML (custom-landing.js), how to upload it and how to check it. Only the panel
// reads them, so the store does not download their text.

// The store's rules for the HTML. Both prompts carry them: a change made while polishing has to
// keep them too.
const RULES = [
  '1. COMPRA: todo botón de compra es exactamente <a href="/checkout">…</a>, con el mismo estilo que tenía. Reemplazá cualquier otro destino de compra: links a Hotmart, Stripe, Gumroad, WhatsApp u otro checkout, <form>, <button> con onclick y redirecciones por JavaScript (location.href, window.open). Solo un <a href="/checkout"> abre el checkout. Tiene que haber al menos uno.',
  '2. PRECIOS: todo importe del producto se escribe con estas variables, tal cual y SIN símbolo de moneda delante (ya llegan con él): {{price}} = precio de venta · {{original_price}} = precio normal tachado · {{savings}} = cuánto se ahorra · {{currency}} = código de moneda (ej. USD). Reemplazá TODOS los precios del producto (hero, caja de oferta, barra fija, cierre, scripts); ninguno queda escrito a mano. Cualquier OTRO importe que la página mencione (el valor de un bono, lo que costaba algo, un total de extras) va como {{amount:17}} o {{amount:17.50}}: el número en la moneda de la tienda, con punto decimal, sin separador de miles y sin símbolo ni «US$» delante. La tienda muestra cada importe en la moneda de quien visita, así que un importe escrito a mano quedaría en otra moneda que el precio. Ninguna otra variable con {{ }}: la tienda rechaza el HTML.',
  '3. DESCUENTO: la tienda puede no tener un precio normal mayor que el de venta. En ese caso borra entero el elemento más chico que contiene {{original_price}} o {{savings}}, así que cada una va en un elemento propio que solo tenga esa frase (<s>{{original_price}}</s>, <span>Ahorrás {{savings}}</span>), nunca suelta dentro de un banner, una sección o un botón. Una frase que afirma un descuento sin usar esas variables («-70% OFF», «Antes $47») lleva data-if="has_discount" en un <span> propio que la envuelva solo a ella, y desaparece igual. NO marques nada más: los banners y barras promocionales, la urgencia («Oferta por tiempo limitado», «Últimas unidades»), las cuentas regresivas, los bonos, la garantía y los envíos se muestran siempre, haya o no descuento. Ningún botón de compra va dentro de un elemento que se borra. Los porcentajes y los importes escritos a mano (ej. «Bono valorado en $47») no se recalculan.',
  '4. FORMATO: un fragmento de HTML, sin <!doctype>, <html>, <head> ni <body>; los <style>, <script> y <link> de fuentes van dentro. Las fuentes de Google se cargan sin frenar la página: en vez de un <link rel="stylesheet"> al principio, un <script> al final que agregue ese <link> al <body> (con display=swap en la URL), y arriba de todo <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>. Si la landing usa un framework o un build (React, Next, Vue, Astro, Tailwind, etc.), entregá el resultado ya renderizado, con su CSS y su JavaScript dentro. Máximo 400 KB: nada de imágenes en base64.',
  '5. ARCHIVOS: conservá las URLs públicas que ya funcionan y usá las imágenes de la tienda donde correspondan. Revisá las rutas locales en el HTML, el CSS y los scripts. Antes de entregar la landing, subí cada archivo local que necesite y reemplazá todas sus referencias con la URL pública devuelta, incluso en srcset, poster y fondos CSS.',
  '6. AISLAMIENTO: la página corre en un iframe aislado. localStorage, sessionStorage, cookies e indexedDB fallan (si algo los usa, como una cuenta regresiva, hacelo funcionar sin ellos); los formularios no se envían (sacalos); quitá píxeles y analítica propios (Meta Pixel, Google Analytics, GTM, TikTok, Hotjar), porque la tienda ya los dispara. Si un script falla, el contenido tiene que seguir visible.',
  '7. ENLACES: para ir a otra parte de la página, <a href="#id-del-bloque">. Cualquier otro enlace se abre en una pestaña nueva.',
  '8. GARANTÍA: si la página habla de garantía, indicá que la devolución del dinero se puede solicitar de por vida por soporte. Actualizá también los plazos antiguos en preguntas frecuentes, sellos y cierres. No prometas que el comprador conservará el acceso después de un reembolso.',
];

// The landing's own address in the store and the header that opens it, for the commands below.
function landingAccess({ upload, storeId }) {
  if (!upload?.url || !upload.token || !storeId) throw new Error('Faltan los datos de subida para preparar el prompt.');
  // Same site as the assets' upload, with the store in the path.
  const at = path => new URL(path + encodeURIComponent(storeId), upload.url).href;
  return { url: at(CUSTOM_UPLOAD_PATH), header: `-H "Authorization: Bearer ${upload.token}"` };
}

const assetLines = upload => [
  'CÓMO SUBIR LOS ARCHIVOS',
  `Desde tu entorno de trabajo, enviá un POST por archivo a ${upload.url}`,
  `Authorization: Bearer ${upload.token}`,
  'Elegí el archivo de tu proyecto y su tipo MIME real. Enviá ese tipo en Content-Type y los bytes del archivo como cuerpo binario. Leé el campo url de la respuesta JSON y usalo tal cual en la landing. Si falla una subida, resolvela antes de subir la landing.',
  'Usá el token únicamente en el encabezado de estas peticiones. En el HTML final incluí solo las URLs públicas de los archivos.',
];

const sendLines = ({ url, header }) => [
  'CÓMO SUBIR LA LANDING',
  'Enviá el archivo ateneo-landing.html tal cual, con el mismo token:',
  `curl -sS -X POST "${url}" ${header} -H "Content-Type: text/html; charset=utf-8" --data-binary @ateneo-landing.html`,
  'La respuesta es JSON. Con "ok": true quedó guardada como borrador de la tienda: no se publica sola, yo la reviso y la publico desde el panel. Comprobá que "bytes" y "sha256" son los de tu archivo. Con "errors", corregí en el archivo lo que dicen y volvé a subirlo. Cada subida reemplaza el borrador anterior. Si trae "hidden" con elementos, son las partes que la tienda no muestra hoy porque no tiene precio tachado: revisá que ninguna sea un banner o un bloque que tenga que verse siempre (regla 3) y pasame la lista.',
];

// The draft as the buyer would see it, saved to a file: what the agent compares with its original.
const viewCommand = ({ url, header }) => `curl -sS -f "${url}?view=${CUSTOM_STORE_VIEW}" ${header} -o ateneo-vista.html`;

// What the seller gives the agent that already built their landing (in its own project): the
// contract first, and the one thing it must not do, redesign the page. The product name points
// to the landing; the store's images replace local ones.
export function customLandingPrompt({ productName = '', images = [], upload, storeId }) {
  const access = landingAccess({ upload, storeId });
  return [
    `Exportá la landing de venta que ya tenés en este proyecto${productName ? ` (la de «${productName}»)` : ''} a un único archivo HTML y subilo a mi tienda de Ateneo con el comando de abajo, sin pegarlo en el chat. La tienda pone los precios y abre su propio checkout.`,
    '',
    '⚠️ NO TOQUES EL DISEÑO',
    'La landing tiene que quedar IDÉNTICA a la que tenés: mismos bloques y en el mismo orden, mismos textos, colores, tipografías, imágenes, tamaños, espaciados y animaciones, en celular y en escritorio. No rediseñes, no "mejores", no simplifiques, no resumas textos, no agregues ni quites secciones. Lo ÚNICO que cambia es lo que exigen las reglas de abajo, y con el mínimo cambio posible.',
    '',
    'CÓMO ARMAR EL ARCHIVO (para que no se pierda nada)',
    'a. Partí del resultado real, nunca de una versión nueva: si la landing es un HTML estático, copiá el archivo; si usa un framework o un build, generá el build y tomá el HTML que produce, con su CSS y su JavaScript.',
    'b. Uní todo en un solo archivo, ateneo-landing.html, con comandos o un script, no escribiéndolo vos.',
    'c. Aplicá las reglas de abajo con reemplazos puntuales sobre ese archivo (buscar y reemplazar, o ediciones de pocas líneas). Nunca vuelvas a escribir el archivo ni una sección entera, ni a mano ni de memoria: así se pierden textos, bloques y estilos.',
    'd. Si algo no entra o no podés cumplir una regla sin sacar contenido (por ejemplo, el archivo pasa de 400 KB), no recortes ni simplifiques: frená y contame qué pasa.',
    '',
    'REGLAS (obligatorias: si una no se cumple, la tienda rechaza la landing o la compra no funciona)',
    ...RULES,
    '',
    ...(images.length ? ['IMÁGENES DE LA TIENDA', ...images.map(image => `- ${image.label}: ${image.url}`), ''] : []),
    ...assetLines(upload),
    '',
    'ANTES DE SUBIR LA LANDING, VERIFICÁ',
    '- Abriste el archivo en un navegador y se ve idéntico a tu landing en celular (390 px) y en escritorio, bloque por bloque.',
    '- Lo comparaste con el original: mismo texto visible y la misma cantidad de bloques, imágenes y botones. Lo único distinto son los reemplazos que piden las reglas.',
    '- Todos los botones de compra son <a href="/checkout">; no queda ningún precio ni otro importe escrito a mano, y las únicas variables son las cuatro de precio y {{amount:…}}.',
    '- Sin rutas de imagen locales, sin <html>/<head>/<body>, sin localStorage, cookies, formularios ni píxeles.',
    '',
    ...sendLines(access),
    '',
    'DESPUÉS DE SUBIR, MIRALA COMO LA MUESTRA LA TIENDA',
    'Bajá la página que ve el comprador (el borrador con los precios de la tienda, dentro de su iframe aislado) y abrila en un navegador:',
    viewCommand(access),
    'Comparala con tu landing original en celular (390 px) y en escritorio, bloque por bloque. Si algo se ve distinto (una tipografía que no carga, un espaciado, una animación, un bloque que falta), corregilo en ateneo-landing.html con un reemplazo puntual, volvé a subirlo y volvé a mirar. Lo que figura en "hidden" no aparece en esta vista.',
    '',
    'RESPUESTA: no pegues el HTML en el chat. Decime solo si la subida quedó bien (bytes guardados), qué reemplazos hiciste por las reglas y cualquier otra diferencia con el original.',
  ].join('\n');
}

// The second round: the landing is already in the store and the seller wants some parts polished.
// The agent starts from the store's draft (no new export, no asset uploaded again), changes only
// what is asked and shows it with a diff. The seller writes the changes after the last line.
export function customAdjustPrompt({ productName = '', upload, storeId }) {
  const access = landingAccess({ upload, storeId });
  return [
    `Vamos a pulir la landing${productName ? ` de «${productName}»` : ''} que ya está subida como borrador en mi tienda de Ateneo. Hacé SOLO los cambios que te pido al final de este mensaje: todo lo demás queda exactamente como está.`,
    '',
    'CÓMO TRABAJAR',
    'a. Bajá el borrador de la tienda y guardá una copia para comparar. Ese archivo es la versión que vale (puede tener cambios que tu proyecto no tiene): trabajá sobre él y no vuelvas a exportar la landing desde el proyecto.',
    `curl -sS -f "${access.url}" ${access.header} -o ateneo-landing.html && cp ateneo-landing.html ateneo-landing.base.html`,
    'b. Bajá la página que ve el comprador (el borrador con los precios de la tienda, dentro de su iframe aislado), abrila en un navegador en celular (390 px) y en escritorio y ubicá ahí lo que te pido:',
    viewCommand(access),
    'c. Si te pido que algo quede como en el original, poné esa vista al lado de tu landing original y anotá las diferencias concretas de esa parte (tipografía, tamaños, espaciados, colores, imágenes, animaciones) antes de tocar nada.',
    'd. Editá ateneo-landing.html con reemplazos puntuales en las líneas de esa parte. No reescribas el archivo ni una sección entera, y no toques los bloques que no nombré, ni siquiera para mejorarlos.',
    'e. Las imágenes y los demás archivos ya están subidos y sus URLs están en el HTML: no los vuelvas a subir ni cambies esas URLs. Subí un archivo solo si un cambio necesita uno nuevo.',
    'f. Antes de subir, corré diff ateneo-landing.base.html ateneo-landing.html: cada diferencia tiene que salir de un cambio pedido (si el HTML viene en pocas líneas muy largas, usá git diff --no-index --word-diff). Si aparece otra cosa, deshacela.',
    'g. Subí el archivo, volvé a bajar la vista de la tienda y comprobá cada cambio en celular y en escritorio. Si algo no quedó, repetí desde d.',
    '',
    'REGLAS DE LA TIENDA (lo que cambies las tiene que seguir cumpliendo)',
    ...RULES,
    '',
    ...assetLines(upload),
    '',
    ...sendLines(access),
    '',
    'RESPUESTA: no pegues el HTML en el chat. Por cada cambio pedido decime qué tocaste y cuántas líneas cambió según el diff. Si ves algo más para corregir, contámelo sin tocarlo.',
    '',
    'CAMBIOS QUE TE PIDO',
    '- ',
  ].join('\n');
}
