// The products of an offer loaded by the seller's agent: instead of filling each product in the
// panel, the agent uploads the covers and the PDFs straight to storage and sends one sheet with
// every product. The result is the same as loading them by hand: the same upload, the same limits
// and the same saving (convex/products.ts importMarket). The market the sheet is sent to decides
// what it does: the original one creates the products (the first load), any other adds its
// language to the products that exist.
import { COMPRESSIBLE_IMAGE_TYPES, IMAGE_MAX_SIDE, IMAGE_QUALITY, MEDIA } from './media.js';
import { PRODUCT_DESCRIPTION_MAX, PRODUCT_NAME_MAX, ROLE_LIMITS } from './limits.js';
import { findLanguage, languageLabel } from './languages.js';

// Asks for an address to upload one file to (the one the panel's file fields use).
export const PRODUCT_UPLOAD_URL_PATH = '/api/products/upload-url';
// The sheet, with the store id as the last part of the path.
export const PRODUCT_IMPORT_PATH = '/api/products/import/';
// An imported product delivers one PDF: links and other formats are loaded in the panel.
export const IMPORT_FILE_TYPE = 'application/pdf';

// The folders the products come from, with the role each one has in the offer.
export const IMPORT_FOLDERS = [
  { folder: 'producto', role: 'main', label: 'producto principal', files: 'documento.pdf · mockup.png' },
  { folder: 'bonos', role: 'bonus', label: 'bonos', files: 'bono-N-<nombre>.pdf · bono-N-<nombre>-mockup.png' },
  { folder: 'upsells', role: 'upsell', label: 'extras del checkout', files: 'upsell-N-<nombre>.pdf · upsell-N-<nombre>-mockup.png' },
  { folder: 'post-purchase', role: 'post_purchase', label: 'producto de post-compra', files: 'documento.pdf · portada.png' },
];
const ROLES = IMPORT_FOLDERS.map(entry => entry.role);
const MAX_PRODUCTS = Object.values(ROLE_LIMITS).reduce((sum, limit) => sum + limit, 0);

// Where the seller's project keeps everything it made for its offers.
const OFFERS_ROOT = 'OFERTAS_CREADAS';
export const IMPORT_FOLDER_MAX = 120;
// What is wrong with the name of an offer's folder, or ''. It is one folder, not a path.
export function importFolderError(value) {
  const name = String(value ?? '').trim();
  if (!name) return 'Carpeta: escribí el nombre de la carpeta de la oferta.';
  if (name.length > IMPORT_FOLDER_MAX) return `Carpeta: usá hasta ${IMPORT_FOLDER_MAX} caracteres.`;
  return /[\\/\u0000-\u001f]/.test(name) || name === '.' || name === '..' ? 'Carpeta: escribí solo el nombre de la carpeta, sin barras.' : '';
}
// The folder of a language inside the offer's: its name in Spanish, in plain lowercase letters
// («Español» → espanol, «Inglés» → ingles).
export function languageFolder(code) {
  const name = findLanguage(code)?.name ?? String(code ?? '');
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
// Where the agent finds the products of an offer in one language.
export const importPath = (folder, language) => `${OFFERS_ROOT}/${String(folder ?? '').trim()}/${languageFolder(language)}/`;

// In the first load a product is the one with its name in its place of the offer: the number in
// a file name only groups the files of one product and orders them.
const nameKey = name => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const sameProduct = (a, b) => a.role === b.role && nameKey(a.name) === nameKey(b.name);

// The sheet as the server takes it, or what is wrong with its shape. The files and the texts
// themselves are checked where the products are saved. A product with `productId` adds a language
// to that product, and its cover is optional: without one, the language shows the original.
export function readImport(body) {
  const list = body?.products;
  if (!Array.isArray(list) || list.length === 0) return { errors: ['La ficha tiene que ser un JSON con "products": una lista con al menos un producto.'] };
  if (list.length > MAX_PRODUCTS) return { errors: [`Una oferta lleva hasta ${MAX_PRODUCTS} productos.`] };
  const errors = [];
  const products = list.map((item, index) => {
    const text = key => (typeof item?.[key] === 'string' ? item[key] : '');
    const label = text('name').trim() ? `«${text('name').trim()}»` : `Producto ${index + 1}`;
    if (!ROLES.includes(item?.role)) errors.push(`${label}: "role" tiene que ser ${ROLES.join(', ')}.`);
    for (const key of ['name', 'file', ...(text('productId').trim() ? [] : ['cover'])]) if (!text(key).trim()) errors.push(`${label}: falta "${key}".`);
    return { role: item?.role, productId: text('productId'), name: text('name'), description: text('description'), cover: text('cover'), file: text('file') };
  });
  return errors.length ? { errors } : { products };
}

const IMAGE_NAMES = { 'image/jpeg': 'JPG', 'image/png': 'PNG' };
const roleLabel = role => IMPORT_FOLDERS.find(entry => entry.role === role)?.label ?? role;

// What the seller gives the agent that has the offer's files.
//   upload    { url, token } of the deployment's upload access
//   storeId   the market the products are loaded in; `language` is its language
//   original  the language of the offer: in any other one, the products exist and get a language
//   folder    the offer's folder in the agent's project
//   products  the ones the offer has: { id, role, name, hasFile } with `hasFile` in `language`
export function productImportPrompt({ upload, storeId, offerName = '', folder = '', language = '', original = language, products = [] }) {
  if (!upload?.url || !upload.token || !storeId) throw new Error('Faltan los datos de subida para preparar el prompt.');
  const at = path => new URL(path, upload.url).href;
  const header = `-H "Authorization: Bearer ${upload.token}"`;
  const firstLoad = language === original;
  const name = languageLabel(language), originalName = languageLabel(original);
  const inLanguage = name ? `, en ${name}` : '';
  const offer = offerName ? ` «${offerName}»` : '';
  const quality = Math.round(IMAGE_QUALITY * 100);
  const compressible = COMPRESSIBLE_IMAGE_TYPES.map(type => IMAGE_NAMES[type] ?? type).join(' y ');
  const listed = product => `- ${roleLabel(product.role)}: ${product.name}`;
  const pending = products.filter(product => !product.hasFile), done = products.filter(product => product.hasFile);
  const where = folder.trim()
    ? `Los archivos están en ${importPath(folder, language)} (si la carpeta del idioma tiene otro nombre en tu proyecto, usá la de ${name || 'ese idioma'}).`
    : `Los archivos están en la carpeta de esta oferta, dentro de la del idioma (${OFFERS_ROOT}/<oferta>/<idioma>/).`;
  return [
    firstLoad
      ? `Cargá en mi tienda de Ateneo los productos de la oferta${offer}${inLanguage}, con los archivos que ya tenés en este proyecto. Subís cada archivo y al final mandás una sola ficha con todos los productos: quedan creados igual que si los cargara a mano en el panel. No toques precios: los pongo yo después.`
      : `Sumá a mi tienda de Ateneo la versión en ${name} de los productos de la oferta${offer}, con los archivos que ya tenés en este proyecto. Los productos ya existen en ${originalName}: no se crea ninguno. A cada uno le agregás su PDF, su imagen, su nombre y su descripción en ${name}, igual que si los cargara a mano en el panel. No toques precios ni lo que ya está en ${originalName}.`,
    '',
    'DE DÓNDE SALE CADA PRODUCTO',
    `${where} Si al final de este mensaje te paso otra carpeta o una lista de archivos, usá eso.`,
    ...IMPORT_FOLDERS.map(({ folder: place, role, label, files }) => `- ${place}/ → "role": "${role}" (${label}, hasta ${ROLE_LIMITS[role]}): ${files}`),
    `Cada producto lleva un PDF y una imagen. La imagen es el mockup; si un producto no tiene mockup, su portada (portada.png o …-cover.png). Cuando hay mockup, la portada no se sube.${firstLoad ? '' : ` Si un producto no tiene ninguna imagen en ${name}, mandalo sin "cover": se muestra la de ${originalName}.`}`,
    firstLoad
      ? 'El número de un archivo (bono-1, upsell-2) solo agrupa los archivos de un mismo producto y da el orden: en la ficha, los bonos y los extras van en ese orden. Si una carpeta no existe o está vacía, la oferta no tiene ese producto: no inventes ninguno.'
      : 'El número de un archivo (bono-1, upsell-2) agrupa los archivos de un mismo producto y es el mismo en todos los idiomas.',
    '',
    ...(firstLoad ? [] : [
      'A QUÉ PRODUCTO VA CADA ARCHIVO',
      `Cada producto de la ficha lleva el "productId" del producto de la tienda al que corresponde. Para saberlo, buscá el mismo archivo en la carpeta en ${originalName}${folder.trim() ? ` (${importPath(folder, original)})` : ''}: bono-1 en ${name} es el bono-1 en ${originalName}, y ese es el producto de esta lista que tiene su nombre. El producto principal y el de post-compra son uno solo.`,
      ...pending.map(product => `${listed(product)} → "productId": "${product.id}"`),
      ...(done.length ? [`Estos ya tienen su archivo en ${name}: no los mandes.`, ...done.map(listed)] : []),
      '',
    ]),
    'SI ALGO NO ESTÁ CLARO, PREGUNTAME ANTES DE SUBIR',
    `Primero revisá las carpetas y armá la lista de productos, sin subir nada. Si hay algo que no podés resolver con certeza, frená y preguntame, con todas las dudas juntas en un solo mensaje; no adivines ni completes con lo que te parezca. Por ejemplo: un producto sin PDF${firstLoad ? ' o sin imagen' : ''}, un PDF y una imagen que no sabés si son del mismo producto, archivos que no siguen esta convención, más de un PDF para un producto, un nombre que no se deduce del archivo ni del PDF${firstLoad ? ', o más productos de los que una carpeta admite' : `, un archivo en ${name} que no sabés a qué producto de la lista corresponde, o un producto que está en ${name} y no en la lista (no se crea desde acá)`}. Si todo está claro, seguí sin preguntar.`,
    '',
    'NOMBRE Y DESCRIPCIÓN',
    `- "name": el título del producto como lo lee un comprador${inLanguage}. En bonos y extras sale del nombre del archivo (bono-1-improve-my-confidence → «Improve My Confidence»); en el producto principal y la post-compra, del título del PDF. Con sus mayúsculas, acentos y signos, sin el número ni guiones. Hasta ${PRODUCT_NAME_MAX} caracteres.`,
    `- "description": de 2 a 4 frases que le cuentan al comprador qué recibe${inLanguage}, sacadas del contenido real del PDF. Sin precios ni promesas que el PDF no haga. Hasta ${PRODUCT_DESCRIPTION_MAX} caracteres.`,
    '',
    'PREPARÁ LAS IMÁGENES',
    'El panel aliviana cada imagen antes de guardarla. Hacé lo mismo con cada una antes de subirla, sobre una copia (no cambies los archivos del proyecto):',
    `- Solo ${compressible}: pasalas a WebP con calidad ${quality}, conservando la transparencia. GIF, WebP y AVIF se suben tal cual.`,
    `- Si su lado mayor pasa de ${IMAGE_MAX_SIDE} px, achicala hasta ${IMAGE_MAX_SIDE} px sin deformarla. Una imagen más chica no se agranda.`,
    '- Si el resultado no pesa menos que el original, subí el original.',
    `Con Pillow, por ejemplo: imagen.thumbnail((${IMAGE_MAX_SIDE}, ${IMAGE_MAX_SIDE})) y después imagen.save(destino, "WEBP", quality=${quality}).`,
    `Límites: cada imagen ${MEDIA.image.formats}, hasta ${MEDIA.image.maxMB} MB; cada PDF hasta ${MEDIA.file.maxMB} MB.`,
    '',
    'CÓMO SUBIR CADA ARCHIVO',
    'Por cada archivo (PDF o imagen), dos pasos:',
    '1. Pedí una dirección de subida. Sirve para un solo archivo:',
    `curl -sS -X POST "${at(PRODUCT_UPLOAD_URL_PATH)}" ${header}`,
    'Responde {"uploadUrl":"…"}.',
    '2. Mandá el archivo a esa dirección, con su tipo real en Content-Type (application/pdf, image/webp, image/png…) y los bytes como cuerpo:',
    'curl -sS -X POST "<uploadUrl>" -H "Content-Type: application/pdf" --data-binary @archivo.pdf',
    'Responde {"storageId":"…"}: anotá ese id junto al archivo y a su tamaño en bytes. Si una subida falla o se corta, pedí otra dirección y repetila antes de seguir. Subí cada archivo para esta carga: no uses ids de otras subidas.',
    'Usá el token únicamente en el encabezado de las peticiones a mi tienda.',
    '',
    'LA FICHA',
    'Armá el archivo ateneo-productos.json con todos los productos, con un script y no a mano:',
    `{ "products": [ { "role": "main", ${firstLoad ? '' : '"productId": "<id de la lista>", '}"name": "…", "description": "…", "cover": "<storageId de la imagen>", "file": "<storageId del PDF>" } ] }`,
    'Y mandalo:',
    `curl -sS -X POST "${at(PRODUCT_IMPORT_PATH + encodeURIComponent(storeId))}" ${header} -H "Content-Type: application/json" --data-binary @ateneo-productos.json`,
    `Se guardan todos o ninguno. Con "errors", no se guardó nada: corregí lo que dicen (un archivo rechazado hay que subirlo de nuevo; los demás ids siguen sirviendo) y volvé a mandar la ficha. Con "ok": true, ${firstLoad ? '"created" son los productos creados y "skipped" los que la oferta ya tenía con ese nombre' : `"updated" son los productos que ya tienen su versión en ${name} y "skipped" los que ya tenían archivo en ${name}`}, que quedan como estaban: mandar la ficha otra vez no duplica ni reemplaza nada. "missing" son los productos de la oferta que siguen sin archivo en ${name || 'este idioma'}.`,
    '',
    ...(firstLoad && products.length ? ['PRODUCTOS QUE LA OFERTA YA TIENE (no los mandes de nuevo)', ...products.map(listed), ''] : []),
    'ANTES DE TERMINAR, VERIFICÁ',
    '- Cada subida respondió con su storageId.',
    `- En "${firstLoad ? 'created' : 'updated'}", los "bytes" de "file" y de "cover" de cada producto son los del archivo que subiste.`,
    firstLoad ? '- Están todos los productos de las carpetas, cada uno con su PDF y su imagen, y ninguno de más.' : `- Cada producto de la lista quedó con su PDF en ${name}, y "missing" está vacío o solo trae lo que no existe en ${name} en este proyecto.`,
    '',
    `RESPUESTA: una tabla con cada producto (lugar en la oferta, nombre, PDF, imagen) y cómo quedó (${firstLoad ? 'creado o ya existía' : 'actualizado o ya tenía archivo'}), lo que figure en "missing" y cualquier archivo que no hayas podido subir.`,
  ].join('\n');
}
