import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ENGLISH } from '../shared/locales/index.js';
import { TEXT_COUNT } from '../shared/locales/status.js';
import { TEXT_SECTIONS, addLanguagePrompt, newLanguageErrors } from '../shared/locales/prompt.js';
import { LanguagesView } from '../src/panel/global/LanguagesPage.jsx';

describe('the prompt to add a store language', () => {
  const prompt = addLanguagePrompt({ name: ' Klingon ', code: 'ZZ', variant: 'Qo’noS', address: 'formal', notes: 'Usar «offert»\npara gratis' });

  it('carries what the seller chose', () => {
    expect(prompt).toContain('Agregá el idioma Klingon (código `zz`)');
    expect(prompt).toContain('- País o variante: Qo’noS');
    expect(prompt).toContain('- Trato al lector: formal (usted)');
    // A store's currency is not a matter of its language any more: the prompt asks for none.
    expect(prompt).not.toMatch(/moneda/i);
    expect(prompt).toContain('- Notas: Usar «offert» para gratis');
    expect(prompt).toContain('`shared/locales/zz.js`');
    expect(prompt).toContain('acepta `zz` como `locale`');
    // What was left empty is left to Claude Code to propose, and no «Notas» line is written.
    const bare = addLanguagePrompt({ name: 'Klingon', code: 'zz' });
    expect(bare).toContain('decime cuál elegís');
    expect(bare).toContain('- Trato al lector: informal (tuteo)');
    expect(bare).not.toContain('- Notas:');
    expect(bare).not.toMatch(/undefined|null/);
  });

  it('lists every section of a language file, so it never lags behind the code', () => {
    expect(TEXT_SECTIONS.map(section => section.name)).toEqual(Object.keys(ENGLISH).filter(name => name !== 'meta'));
    expect(TEXT_SECTIONS.reduce((total, section) => total + section.texts, 0)).toBe(TEXT_COUNT);
    for (const { name, texts, note } of TEXT_SECTIONS) {
      expect(prompt, name).toContain(`\`${name}\` (${texts})`);
      expect(note, `${name}: falta su descripción en SECTION_NOTES de shared/locales/prompt.js`).toBeTruthy();
    }
    expect(prompt).toContain(`(${TEXT_COUNT} textos)`);
    // The process and its guard rails.
    for (const text of ['README.md', '`LOCALES`', 'pnpm test', 'pnpm build', 'marcadores entre llaves', 'translationNote', 'claimTerms', 'noticeRegion', 'No despliegues ni hagas commit']) expect(prompt).toContain(text);
  });

  it('asks for a name and a two-letter code that is not a store language yet', () => {
    expect(newLanguageErrors({ name: 'Klingon', code: 'zz' })).toEqual({});
    expect(newLanguageErrors({ name: ' ', code: 'fra' })).toEqual({ name: expect.any(String), code: expect.stringContaining('dos letras') });
    expect(newLanguageErrors({ name: 'Polaco', code: ' PL ' }).code).toContain('ya es un idioma de tienda (polaco)');
    expect(newLanguageErrors({ name: 'X', code: '1a' }).code).toBeTruthy();
  });
});

describe('the «Idiomas» page of the panel', () => {
  it('shows what every store language has, and the stores selling in each', () => {
    const html = renderToStaticMarkup(createElement(LanguagesView, { stores: [{ _id: 'a', name: 'Guía Fit', language: 'pl' }, { _id: 'b', name: 'Tienda sin idioma', language: '' }] }));
    for (const text of ['Español', 'Inglés', 'Portugués', 'Lituano', 'Polaco', 'Polski', 'pl-PL', 'Polonia', 'Completo', '1 mercado', 'Guía Fit', 'Ninguno', 'Agregar un idioma', 'Armar el prompt']) expect(html, text).toContain(text);
    expect(html).not.toContain('Faltan');
    expect(html).not.toContain('Tienda sin idioma');
    // Before the stores arrive, nothing is claimed about them.
    expect(renderToStaticMarkup(createElement(LanguagesView, { stores: undefined }))).not.toMatch(/Ninguno|mercado<|mercados</);
  });
});
