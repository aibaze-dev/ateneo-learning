import { webviewPostMessage } from './platform.js';
import { observeScripts, scriptHosts } from './script-activity.js';
import { currencyDigits, formatCurrency } from './currencies.js';
import { storeLocale } from './languages.js';

// Custom landing: an HTML page written elsewhere (by an agent) and pasted as is. Its contract is
// the HTML's own: independent blocks with their <style> (and optional <script> and Google Fonts
// <link>), buy buttons as <a href="/checkout">, four price variables filled with the store's
// prices every time the page is shown, and {{amount:N}} for any other amount it states.

export const CUSTOM_VARIABLES = ['price', 'original_price', 'savings', 'currency'];
export const CUSTOM_MAX_BYTES = 400 * 1024;
// Direct upload of the landing's file: POST <site>/api/landings/custom/<storeId> (convex/http.ts).
export const CUSTOM_UPLOAD_PATH = '/api/landings/custom/';
// The same address read back with GET is the draft's file; with ?view=store, the page the store shows.
export const CUSTOM_STORE_VIEW = 'store';
// Parts that only make sense with a regular price above the price.
const DISCOUNT_VARIABLES = ['original_price', 'savings'];
const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;
// {{amount:17}} or {{amount:17.50}}: any other amount the page states (the value of a bonus, what
// something used to cost), typed in the store's currency. It is written like the prices, so a
// visitor elsewhere reads every amount of the page in one currency.
const AMOUNT = /^amount:\s*(\d{1,9}(?:\.\d{1,2})?)$/;
const typedAmount = name => { const match = AMOUNT.exec(name); return match ? Number(match[1]) : null; };
const CHECKOUT_LINK = /<a\b[^>]*\bhref\s*=\s*(["'])\/checkout(?:[?#][^"']*)?\1/i;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

// The store's rules for the HTML. Both prompts carry them: a change made while polishing has to
// keep them too.
const RULES = [
  '1. COMPRA: todo botón de compra es exactamente <a href="/checkout">…</a>, con el mismo estilo que tenía. Reemplazá cualquier otro destino de compra: links a Hotmart, Stripe, Gumroad, WhatsApp u otro checkout, <form>, <button> con onclick y redirecciones por JavaScript (location.href, window.open). Solo un <a href="/checkout"> abre el checkout. Tiene que haber al menos uno.',
  '2. PRECIOS: todo importe del producto se escribe con estas variables, tal cual y SIN símbolo de moneda delante (ya llegan con él): {{price}} = precio de venta · {{original_price}} = precio normal tachado · {{savings}} = cuánto se ahorra · {{currency}} = código de moneda (ej. USD). Reemplazá TODOS los precios del producto (hero, caja de oferta, barra fija, cierre, scripts); ninguno queda escrito a mano. Cualquier OTRO importe que la página mencione (el valor de un bono, lo que costaba algo, un total de extras) va como {{amount:17}} o {{amount:17.50}}: el número en la moneda de la tienda, con punto decimal, sin separador de miles y sin símbolo ni «US$» delante. La tienda muestra cada importe en la moneda de quien visita, así que un importe escrito a mano quedaría en otra moneda que el precio. Ninguna otra variable con {{ }}: la tienda rechaza el HTML.',
  '3. DESCUENTO: la tienda puede no tener un precio normal mayor que el de venta. En ese caso borra entero el elemento más chico que contiene {{original_price}} o {{savings}}, así que cada una va en un elemento propio que solo tenga esa frase (<s>{{original_price}}</s>, <span>Ahorrás {{savings}}</span>), nunca suelta dentro de un banner, una sección o un botón. Una frase que afirma un descuento sin usar esas variables («-70% OFF», «Antes $47») lleva data-if="has_discount" en un <span> propio que la envuelva solo a ella, y desaparece igual. NO marques nada más: los banners y barras promocionales, la urgencia («Oferta por tiempo limitado», «Últimas unidades»), las cuentas regresivas, los bonos, la garantía y los envíos se muestran siempre, haya o no descuento. Ningún botón de compra va dentro de un elemento que se borra. Los porcentajes y los importes escritos a mano (ej. «Bono valorado en $47») no se recalculan.',
  '4. FORMATO: un fragmento de HTML, sin <!doctype>, <html>, <head> ni <body>; los <style>, <script> y <link> de fuentes van dentro. Si la landing usa un framework o un build (React, Next, Vue, Astro, Tailwind, etc.), entregá el resultado ya renderizado, con su CSS y su JavaScript dentro. Máximo 400 KB: nada de imágenes en base64.',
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

// A published custom landing has something new to publish: another HTML.
export const customPending = row => Boolean(row?.customPublicationId) && row.customPublicationId !== row.customDraftId;

// An agent often answers inside a Markdown code fence: only the HTML in it is the landing.
const FENCE = /^\s*```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```\s*$/;
export const cleanCustomHtml = html => String(html ?? '').replace(FENCE, '$1');

const withoutComments = html => String(html ?? '').replace(COMMENT, '');
const byteLength = text => new TextEncoder().encode(text).length;

// The seller reads these: Spanish, one per problem.
const CUSTOM_BUTTON_IN_DISCOUNT = 'Un botón de compra desaparece cuando el mercado no tiene precio tachado: está dentro del elemento que contiene {{original_price}} o {{savings}}, o de uno marcado data-if="has_discount". Dejá esa frase en un elemento propio (un <span>, por ejemplo) que no incluya el botón.';
export const CUSTOM_TOO_BIG = `El HTML pesa más de ${CUSTOM_MAX_BYTES / 1024} KB. Quitá imágenes incrustadas o partes repetidas.`;
export function validateCustomHtml(html) {
  const text = String(html ?? '');
  if (!text.trim()) return ['Pegá el HTML de la landing.'];
  const errors = [];
  if (byteLength(text) > CUSTOM_MAX_BYTES) errors.push(CUSTOM_TOO_BIG);
  const code = withoutComments(text);
  const unknown = [...new Set([...code.matchAll(VARIABLE)].map(match => match[1]).filter(name => !CUSTOM_VARIABLES.includes(name) && typedAmount(name) === null))];
  if (unknown.length) errors.push(`Variable desconocida: ${unknown.map(name => `{{${name}}}`).join(', ')}. Usá solo ${CUSTOM_VARIABLES.map(name => `{{${name}}}`).join(', ')}, y {{amount:17}} para otro importe (el número solo, con punto decimal).`);
  if (!CHECKOUT_LINK.test(code)) errors.push('Falta un botón de compra: ningún enlace va a /checkout (<a href="/checkout">).');
  // The store's prices change without touching the HTML: it has to sell with and without a discount.
  else if (discountElements(text).some(element => CHECKOUT_LINK.test(withoutComments(text.slice(element.start, element.end))))) errors.push(CUSTOM_BUTTON_IN_DISCOUNT);
  return errors;
}

// The store's prices as the page shows them. Without a regular price above the price there is no
// discount: the parts that announce one are removed (removeDiscountParts).
// `money` writes them for a visitor who pays in another currency (visitor-prices.js): without it
// they are the store's own.
export function customPriceValues({ price, compareAtPrice, currency, money = undefined }) {
  const code = String(currency ?? '').toUpperCase();
  const hasDiscount = typeof compareAtPrice === 'number' && compareAtPrice > price;
  const write = money ?? (amount => formatCurrency(amount, code));
  return {
    price: write(price),
    original_price: hasDiscount ? write(compareAtPrice) : '',
    savings: hasDiscount ? (money ? money.minus(compareAtPrice, price) : write(compareAtPrice - price)) : '',
    currency: money?.currency ?? code,
    hasDiscount,
    // What {{amount:17}} reads: 17 of the store's currency, written like the prices above.
    amount: typed => write(Math.round(typed * 10 ** currencyDigits(code))),
  };
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function fillCustomVariables(html, values) {
  return String(html ?? '').replace(VARIABLE, (match, name) => {
    if (CUSTOM_VARIABLES.includes(name)) return escapeHtml(values[name] ?? '');
    const typed = typedAmount(name);
    return typed !== null && values.amount ? escapeHtml(values.amount(typed)) : match;
  });
}

// A light reading of the HTML's elements, enough to find which one holds a text and remove it.
// It works on the server, in tests and in the browser alike; raw text (script, style, textarea),
// comments, void elements and unclosed tags are taken into account.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

export function parseElements(html) {
  const elements = [];
  const stack = [];
  TAG.lastIndex = 0;
  let match;
  while ((match = TAG.exec(html))) {
    const [whole, closing, rawName, attrs = ''] = match;
    if (!rawName) continue;
    const name = rawName.toLowerCase();
    const start = match.index;
    if (closing) {
      const at = stack.findLastIndex(element => element.name === name);
      if (at < 0) continue;
      // Elements left open inside it (an unclosed <p> or <li>) end where it closes.
      while (stack.length > at + 1) {
        const open = stack.pop();
        open.closeStart = open.end = start;
      }
      const element = stack.pop();
      element.closeStart = start;
      element.end = start + whole.length;
      continue;
    }
    const element = { name, attrs, start, openEnd: start + whole.length, closeStart: html.length, end: html.length, parent: stack.at(-1) ?? null };
    elements.push(element);
    if (VOID.has(name) || /\/\s*$/.test(attrs)) { element.closeStart = element.end = element.openEnd; continue; }
    if (RAW.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'ig');
      close.lastIndex = element.openEnd;
      const found = close.exec(html);
      element.closeStart = found ? found.index : html.length;
      element.end = found ? found.index + found[0].length : html.length;
      TAG.lastIndex = element.end;
      continue;
    }
    stack.push(element);
  }
  return elements;
}

const contains = (outer, inner) => outer.start <= inner.start && inner.end <= outer.end && outer !== inner;
const hasDiscountFlag = element => /\bdata-if\s*=\s*(["']?)has_discount\1(?=[\s/>]|$)/i.test(element.attrs);

// Without a discount: the innermost element that holds {{original_price}} or {{savings}} goes,
// and so does its parent when all it has left is a label ending in «:» («Precio normal: <s>…</s>»).
// An element marked data-if="has_discount" goes whole. Comments are not read.
// Returns those elements, outermost only, from the last one in the text to the first.
function discountElements(text) {
  const elements = parseElements(text);
  const comments = [...text.matchAll(COMMENT)].map(match => [match.index, match.index + match[0].length]);
  const inComment = at => comments.some(([from, to]) => at >= from && at < to);
  const removed = new Set(elements.filter(hasDiscountFlag));
  for (const match of text.matchAll(VARIABLE)) {
    if (!DISCOUNT_VARIABLES.includes(match[1]) || inComment(match.index)) continue;
    const holder = elements.filter(element => element.start <= match.index && match.index < element.end).at(-1);
    // Inside a script or a style the variable is just filled with '': removing it would take the
    // block's carousel, countdown or styles with it.
    if (!holder || RAW.has(holder.name)) continue;
    removed.add(holder);
    const parent = holder.parent;
    if (!parent || !(parent.closeStart > parent.openEnd)) continue;
    const children = elements.filter(element => element.parent === parent);
    if (children.some(child => !removed.has(child) && child !== holder)) continue;
    let rest = text.slice(parent.openEnd, parent.closeStart);
    for (const child of [...children].sort((a, b) => b.start - a.start)) rest = rest.slice(0, child.start - parent.openEnd) + rest.slice(child.end - parent.openEnd);
    const label = rest.replace(COMMENT, '').replace(/&nbsp;/g, ' ').trim();
    if (label.endsWith(':')) removed.add(parent);
  }
  // Only the outermost of nested removals cut the text.
  return [...removed].filter(element => ![...removed].some(other => contains(other, element))).sort((a, b) => b.start - a.start);
}

export function removeDiscountParts(html) {
  let result = String(html ?? '');
  for (const element of discountElements(result)) result = result.slice(0, element.start) + result.slice(element.end);
  return result;
}

// What each of those parts says, in page order: the seller sees what a store without a regular
// price is not showing, instead of finding a banner missing.
const HIDDEN_CODE = /<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
export function discountParts(html) {
  const text = String(html ?? '');
  return discountElements(text).reverse().map(element => {
    const said = text.slice(element.start, element.end).replace(COMMENT, '').replace(HIDDEN_CODE, '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    if (!said) return `<${element.name}>`;
    return said.length > 90 ? `${said.slice(0, 90).trimEnd()}…` : said;
  });
}

export function resolveCustomHtml(html, values) {
  return fillCustomVariables(values.hasDiscount ? html : removeDiscountParts(html), values);
}

// Inside the sandboxed frame, links are taken over before the page's own scripts see them:
// - /checkout asks the page that holds the frame to open the checkout;
// - #id scrolls to that element (a srcdoc document resolves "#id" against the store's own address,
//   so left alone it would load the store inside the frame);
// - any other link without a target opens in a new tab, never inside the frame.
// A page script that already handled the click (defaultPrevented) keeps it, except for /checkout.
const BRIDGE = `<script>(function(){
document.addEventListener('click',function(event){
var link=event.target&&event.target.closest?event.target.closest('a[href]'):null;if(!link)return;
var href=(link.getAttribute('href')||'').trim();
if(/^\\/checkout(?:[?#]|$)/.test(href)){event.preventDefault();parent.postMessage({type:'ateneo:checkout'},'*');return;}
if(event.defaultPrevented||event.button!==0)return;
if(href.charAt(0)==='#'){event.preventDefault();var id='';try{id=decodeURIComponent(href.slice(1));}catch(e){id=href.slice(1);}
var target=id&&(document.getElementById(id)||document.getElementsByName(id)[0]);
if(target)target.scrollIntoView({behavior:'smooth',block:'start'});else if(!id||id==='top')window.scrollTo({top:0,behavior:'smooth'});return;}
if(/^javascript:/i.test(href)||(link.getAttribute('target')||'').trim())return;
event.preventDefault();window.open(link.href,'_blank','noopener');
});
})();</script>`;
export const CUSTOM_CHECKOUT_MESSAGE = 'ateneo:checkout';
// Scripts run, but without Ateneo's origin. Links opened in a new tab are ordinary pages.
export const CUSTOM_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';

// Only generated for the published storefront. Run before any seller script,
// separately from link handling. Only bounded error text crosses the sandbox, never a rejected object.
export const LANDING_ERROR_MESSAGE = 'ateneo:landing-error';
const ERROR_LISTENER = `<script>(function(){
var remaining=5,lastBridge=-Infinity,observer;
try{observer=(${observeScripts})(document,${JSON.stringify(scriptHosts)},function(){return true;});}catch(e){}
function notify(kind,line,column,error,fallback,filename){
  if(remaining<=0)return;
  if(kind==='webview-postmessage'){
    var now=Date.now();
    if(now-lastBridge<=5000)return;
    lastBridge=now;
  }
  remaining--;
  try{
    var message=typeof error==='string'?error:error&&error.message;
    var name=error&&error.name;
    var data={type:'${LANDING_ERROR_MESSAGE}',kind:kind,line:line||0,column:column||0,
      message:typeof message==='string'?message.slice(0,4000):fallback,
      name:typeof name==='string'?name.slice(0,80):undefined};
    if(kind==='script'&&observer){
      try{data.activity=observer.snapshot(filename);}catch(e){}
    }
    parent.postMessage(data,'*');
  }
  catch(e){/* A broken diagnostic channel must not trigger another error. */}
}
function isBridgeError(value){
  try{
    var message=typeof value==='string'?value:value&&value.message;
    return typeof message==='string'&&${webviewPostMessage}.test(message);
  }catch(e){return false;}
}
window.addEventListener('error',function(e){
  notify(isBridgeError(e.message)||isBridgeError(e.error)?'webview-postmessage':'script',e.lineno,e.colno,e.error,e.message,e.filename);
});
window.addEventListener('unhandledrejection',function(e){
  notify(isBridgeError(e.reason)?'webview-postmessage':'promise',0,0,e.reason);
});
})();</script>`;

// Add hints before the frame starts fetching. Keep the seller's markup intact,
// including quoted attribute values that happen to contain words like "loading".
function withImageLoading(html) {
  const images = [];
  let skipUntil = 0;
  for (const { name, start, end, attrs } of parseElements(html)) {
    if (start < skipUntil) continue;
    if (name === 'template' || name === 'noscript' || name === 'iframe') skipUntil = end;
    if (name !== 'img') continue;
    const fields = new Map();
    for (const [, key, double, single, bare] of attrs.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      fields.set(key.toLowerCase(), double ?? single ?? bare ?? '');
    }
    if (!fields.get('src') && !fields.get('srcset')) continue;
    images.push({ at: start + 4, loading: fields.get('loading')?.toLowerCase(), priority: fields.get('fetchpriority')?.toLowerCase() });
  }
  // The first eligible image is the fallback when the author hasn't identified the hero.
  const hero = images.find(img => img.priority === 'high')
    ?? images.find(img => img.loading !== 'lazy' && img.priority !== 'low');
  let result = '', from = 0;
  for (const img of images) {
    const primary = img === hero || img.priority === 'high';
    if (primary ? img.priority != null : img.loading != null) continue;
    result += html.slice(from, img.at) + (primary ? ' fetchpriority="high"' : ' loading="lazy"');
    from = img.at;
  }
  return result + html.slice(from);
}

export function customDocument({ html, language, values, monitor = false }) {
  const content = withImageLoading(resolveCustomHtml(html, values));
  return `<!doctype html><html lang="${escapeHtml(storeLocale(language))}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}</style></head><body>${monitor ? ERROR_LISTENER : ''}${content}${BRIDGE}</body></html>`;
}

// That document as the storefront holds it (CustomLanding.jsx), in one page that opens from a
// file: whoever uploaded the draft sees what the buyer would, sandbox and prices included.
export function customStorePage({ html, language, values, title = '' }) {
  const page = customDocument({ html, language, values });
  return `<!doctype html><html lang="${escapeHtml(storeLocale(language))}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>body{margin:0}iframe{position:fixed;inset:0;display:block;width:100%;height:100dvh;border:0}#checkout{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);margin:0;padding:10px 16px;border-radius:8px;background:CanvasText;color:Canvas;font:14px system-ui,sans-serif}</style></head><body><iframe title="${escapeHtml(title)}" sandbox="${CUSTOM_SANDBOX}" srcdoc="${escapeHtml(page)}"></iframe><p id="checkout" role="status" hidden>Acá la landing publicada abre el checkout.</p><script>addEventListener('message',function(event){if(!event.data||event.data.type!=='${CUSTOM_CHECKOUT_MESSAGE}')return;var note=document.getElementById('checkout');note.hidden=false;setTimeout(function(){note.hidden=true;},3000);});</script></body></html>`;
}
