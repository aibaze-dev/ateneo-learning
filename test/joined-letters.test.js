import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deliveryEmail } from '../convex/lib/email_templates.ts';
import { downloadName } from '../shared/download.js';
import { STORE_LANGUAGE_CODES, joinsLetters } from '../shared/languages.js';
import { LOCALES } from '../shared/locales/index.js';
import { Letters } from '../src/storefront/PurchaseCelebration.jsx';

// Alphabets where a letter is not one character: the pages, emails and files must not take them apart.
const order = { to: 'ana@example.com', name: 'Ana', storeName: 'Tienda', total: 2700, currency: 'usd', items: [{ name: 'Ebook', role: 'main', price: 2700 }], deliveries: [] };
const email = language => deliveryEmail({ ...order, presentation: { language } }).html;

describe('alphabets with combining marks', () => {
  it('never starts an animated piece of the celebration title with a loose mark', () => {
    for (const code of STORE_LANGUAGE_CODES) {
      const title = LOCALES[code].post.celebrationTitle;
      const html = renderToStaticMarkup(createElement(Letters, { text: title }));
      expect(html.replace(/<[^>]+>/g, ''), code).toBe(title);
      expect(html, code).not.toMatch(/>\p{M}/u);
      expect(html, code).not.toMatch(/\s<\/span>/);
    }
    expect(renderToStaticMarkup(createElement(Letters, { text: 'Hola' })).match(/celebration-letter/g)).toHaveLength(4);
  });

  it('keeps the name of a downloaded file in any alphabet', () => {
    const names = {
      'बगीचे की पूरी गाइड': 'बगीचे-की-पूरी-गाइड.pdf', '30 दिन की योजना': '30-दिन-की-योजना.pdf', 'Мой сад: гид': 'Мой-сад-гид.pdf',
      'ガーデンの本': 'ガーデンの本.pdf', '정원 가이드': '정원-가이드.pdf', 'Οδηγός κήπου': 'Οδηγός-κήπου.pdf', 'a/b\\c:*?"<>|': 'abc.pdf',
    };
    for (const [title, name] of Object.entries(names)) expect(downloadName(title, 'application/pdf')).toBe(name);
    expect(downloadName('///', 'application/pdf')).toBe('download.pdf');
  });

  it('leaves no space between letters where one line joins them, on pages and emails', () => {
    const css = readFileSync('src/theme.css', 'utf8').split('\n').filter(line => line.startsWith(':is(:lang('));
    expect(css).toHaveLength(2);
    for (const rule of css) expect([...rule.matchAll(/:lang\((\w+)\)/g)].map(match => match[1])).toEqual(STORE_LANGUAGE_CODES.filter(joinsLetters));
    expect(email('hi')).not.toContain('letter-spacing');
    expect(email('hi')).toContain('.email-title{line-height:1.3!important}');
    expect(email('es')).toContain('letter-spacing');
    expect(email('es')).not.toContain('.email-title{line-height:1.3!important}');
  });
});
