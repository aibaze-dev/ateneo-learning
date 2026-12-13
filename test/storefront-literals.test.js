import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// A buyer never reads a text written in the JSX: it would be in one language for every store.
// Buyer texts live in shared/locales, one file per language. What is listed here is only ever
// shown to the seller, in the panel's previews of these same screens.
const PREVIEW_ONLY = [
  'Reiniciar prueba', 'Respuestas y perfil de prueba', 'Volver a abrir la vista previa', 'Vista previa · no guarda contactos',
  'Foto o video del kit', 'Foto principal', 'Foto del equipo', 'Espacio para:', 'Opcional · horizontal', 'Opcional · vertical', 'Vertical, 800 × 1000 px',
  'Activá el descuento del producto principal', 'No hay un descuento de post-compra configurado', 'Activá la oferta post-compra',
  'El modal se cerró', 'Activá un video en Post-compra',
];
const ATTRIBUTES = 'aria-label|placeholder|alt|title|label|hint';
const WORD = /\p{L}{3,}/u;
// What sits between a `>` and a `<` of an expression (a > b ? <X /> : <Y />) is code, not text.
const CODE = /^\s*[:)&|?]|(\s\?|&&|\|\||\s:|\(|=>|=)\s*$|[=!]==|\w\(|\.length/;

export function literals(source) {
  const found = [];
  // name="Some text" and name={'Some text'}
  for (const match of source.matchAll(new RegExp(`\\b(?:${ATTRIBUTES})=(?:"([^"{}]*)"|\\{'([^']*)'\\})`, 'g'))) found.push(match[1] ?? match[2]);
  // name={`Some text ${value}`}: the words around the values
  for (const match of source.matchAll(new RegExp(`\\b(?:${ATTRIBUTES})=\\{\`([^\`]*)\`\\}`, 'g'))) found.push(match[1].replace(/\$\{[^}]*\}/g, ' ').trim());
  // name={value || 'Some text'}
  for (const match of source.matchAll(new RegExp(`\\b(?:${ATTRIBUTES})=\\{[^{}]*?(?:\\|\\||\\?\\?)\\s*'([^']*)'\\}`, 'g'))) found.push(match[1]);
  // >Some text< between tags, on one line
  for (const match of source.matchAll(/>([^<>{}\n]*\p{L}{3,}[^<>{}\n]*)</gu)) if (!CODE.test(match[1])) found.push(match[1].trim());
  return found.filter(text => WORD.test(text));
}

const files = ['src/storefront', 'src/templates'].flatMap(folder => readdirSync(folder).filter(name => name.endsWith('.jsx')).map(name => join(folder, name)));

it('finds the texts written in the JSX, and only those', () => {
  expect(literals('<p aria-label="Buy now">Hello there</p><a title={\'Open it\'} alt="" className="big">{copy.x}</a>')).toEqual(['Buy now', 'Open it', 'Hello there']);
  expect(literals('<img alt={`Cover of ${name}`} /><img alt={custom || \'Our team\'} /><b aria-label={`${a} · ${b}`} />')).toEqual(['Cover of', 'Our team']);
  expect(literals('<p className="text-sm">{a > b ? copy.yes : copy.no}</p><img alt={name} />{ready ? <A /> : payment ? <B /> : null}{total > 0 && <C />}')).toEqual([]);
  expect(files.length).toBeGreaterThan(15);
});

it.each(files)('%s shows the buyer no text written in the JSX', file => {
  const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  expect(literals(source).filter(text => !PREVIEW_ONLY.some(allowed => text.includes(allowed)))).toEqual([]);
});
