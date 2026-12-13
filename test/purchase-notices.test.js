import { describe, it, expect } from 'vitest';
import { NOTICE_REGIONS, localizedDefault, noticeRegion, viewLanguage } from '../shared/purchase-notices.js';
import { formatText } from '../shared/locales/index.js';

describe('purchase notices', () => {
  it('shows the purchase notice and the verified seal in the store language', () => {
    expect(localizedDefault('Verified purchase', 'pt')).toBe('Compra verificada');
    expect(localizedDefault('{minutos} min ago', 'pt')).toBe('há {minutos} min');
    expect(localizedDefault('{nombre} purchased the e-book', 'es')).toBe('{nombre} compró el e-book');
    expect(localizedDefault('Verified purchase', 'en')).toBe('Verified purchase');
    expect(localizedDefault('Verified purchase', undefined)).toBe('Verified purchase');
    // Placeholders survive in every localized default.
    expect(localizedDefault('from {ciudad}', 'lt')).toBe('({ciudad})');
    for (const language of ['es', 'pt', 'lt']) for (const text of ['{minutos} min ago', '{nombre} purchased the e-book', 'from {ciudad}']) {
      expect(localizedDefault(text, language).match(/\{[^}]+\}/)[0]).toBe(text.match(/\{[^}]+\}/)[0]);
    }
    expect(viewLanguage({ store: { language: 'pt' }, content: { checkout: { paymentLocale: 'en' } } })).toBe('pt');
    // Notices come from the USA and Europe unless the store's region is another one.
    expect(noticeRegion('br')).toBe('br');
    expect(noticeRegion('mars')).toBe('intl');
    expect(noticeRegion(undefined)).toBe('intl');
    expect(NOTICE_REGIONS.br.places.every(place => !/USA|UK/.test(place))).toBe(true);
    expect(NOTICE_REGIONS.br.names).toHaveLength(NOTICE_REGIONS.intl.names.length);
  });
  it('replaces repeated tokens without interpreting inserted values', () => {
    expect(formatText('{cantidad} spots left at this price', { cantidad: 7 })).toBe('7 spots left at this price');
    expect(formatText('{nombre}: {nombre} {desconocido}', { nombre: '{cantidad}' })).toBe('{cantidad}: {cantidad} {desconocido}');
  });
});
