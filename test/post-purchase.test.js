import { popupJourney } from '../shared/popup-journey.js';
import { postLabels, backPopupConfig, spamNotice } from '../shared/purchase-copy.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { quickCardLabel, initialFunnel, canSpin, claimReopen, funnelStore, openingStage } from '../src/storefront/post-purchase-funnel.js';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { describe, expect, it, vi } from 'vitest';
import { postPurchaseContent, videoSource } from '../shared/post-purchase.js';

describe('post-purchase presentation', () => {
  it.each([['es', 'Pagar'], ['en', 'Pay']])('formats the saved card with the market language %s', (language, verb) => {
    const copy = checkoutConfig({ store: { language } });
    expect(quickCardLabel(copy, '$47.00 USD', { brand: 'visa', last4: '4242' })).toBe(verb + ' $47.00 USD · VISA •••• 4242');
  });

  it('keeps legacy offers usable and respects video and section visibility', () => {
    const legacy = postPurchaseContent();
    expect(legacy.postPurchase.title).toBe('');
    expect(legacy.postPurchase.ctaText).toBe('Yes, add it to my order');
    expect(legacy.postPurchaseVideo).toMatchObject({ enabled: false, url: '' });
    const saved = postPurchaseContent({ postPurchaseVideo: { enabled: false, url: 'https://example.com/video.mp4' }, postPurchaseBenefits: { enabled: false, items: [] } });
    expect(saved.postPurchaseVideo.enabled).toBe(false);
    expect(saved.postPurchaseBenefits.enabled).toBe(false);
  });

  it('uses persuasive defaults for the discount steps and upgrades the old default texts', () => {
    const fresh = postPurchaseContent().postPurchase;
    expect(fresh.downsellTitle).not.toBe('Una oportunidad más');
    expect(postLabels().lastChance).toBe('Last chance');
    expect(fresh.finalTitle).toMatch(/lowest price/);
    expect(fresh.finalTitle).not.toContain(postLabels().lastChance);
    expect(fresh.finalCtaText).toBeTruthy();
    const old = postPurchaseContent({ postPurchase: { downsellTitle: 'Una oportunidad más', downsellText: 'Sumá este producto con un descuento especial.', downsellCtaText: 'Sí, lo quiero con descuento' } }).postPurchase;
    expect(old).toMatchObject({ downsellTitle: fresh.downsellTitle, downsellText: fresh.downsellText, downsellCtaText: fresh.downsellCtaText, finalTitle: fresh.finalTitle });
    const custom = postPurchaseContent({ postPurchase: { downsellTitle: 'Mi título', finalTitle: 'Mi cierre', finalText: '' } }).postPurchase;
    expect(custom).toEqual(fresh);
  });

  it('normalizes video URLs without embedding arbitrary pages', () => {
    expect(videoSource('https://youtu.be/dQw4w9WgXcQ?t=10')).toEqual({ kind: 'embed', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' });
    expect(videoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual(videoSource('https://youtu.be/dQw4w9WgXcQ'));
    expect(videoSource('https://vimeo.com/123456789/abc123')).toEqual({ kind: 'embed', src: 'https://player.vimeo.com/video/123456789?h=abc123' });
    expect(videoSource('https://player.vimeo.com/video/123456789?h=abc123')).toEqual(videoSource('https://vimeo.com/123456789/abc123'));
    expect(videoSource('https://youtu.be/dQw4w9WgXcQ', { autoPlay: true, muted: true }).src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&playsinline=1');
    expect(videoSource('https://vimeo.com/123456789', { autoPlay: true, muted: true }).src).toBe('https://player.vimeo.com/video/123456789?autoplay=1&muted=1');
    expect(videoSource('https://vimeo.com/123456789', { autoPlay: true }).src).toBe('https://player.vimeo.com/video/123456789?autoplay=1&muted=0');
    expect(videoSource('https://cdn.example.com/video.MP4?token=test')).toEqual({ kind: 'video', src: 'https://cdn.example.com/video.MP4?token=test' });
    for (const url of ['', 'javascript:alert(1)', 'data:text/html,a', 'http://example.com/a.mp4', 'https://user:pass@example.com/a.mp4', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://example.com/embed', 'https://youtube.com/watch?v=invalid']) expect(videoSource(url)).toBeNull();
  });
});

describe('editable popups and preview availability', () => {
  const offer = { name: 'Curso', price: 4700, downsellPrice: 3760, finalPrice: 3290, content: {} };
  it('keeps the reopen counts across reloads, also from records of the earlier funnel', () => {
    const counts = { visibility: 1, mouse: 2 };
    const storage = new Map([['post-offer:reload', JSON.stringify({ declined: ['offer', 'downsell', 'final'], reopens: counts })]]);
    vi.stubGlobal('window', { sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } });
    try {
      for (let load = 0; load < 3; load++) {
        const funnel = funnelStore.read('reload');
        expect(funnel).toEqual({ reopens: counts });
        expect(openingStage(offer)).toBe('offer');
        funnelStore.write('reload', funnel);
      }
    } finally { vi.unstubAllGlobals(); }
  });
  const view = () => ({ content: normalizeCheckout({}), postPurchaseOffer: offer, downsell: { price: 2000, finalPrice: 1730 }, offer: { main: { name: 'Guía', price: 2700 }, bonuses: [], upsells: [] } });
  it('lists every modal even when unavailable, using actual configuration', () => {
    expect(popupJourney(view())).toHaveLength(7);
    expect(popupJourney(view()).every(item => item.enabled)).toBe(true);
    const disabled = popupJourney({ ...view(), downsell: null, postPurchaseOffer: null, content: { checkout: { showExit: false } } });
    expect(disabled).toHaveLength(7);
    expect(disabled.filter(item => item.enabled)).toEqual([]);
    const enabled = popupOptions => Object.fromEntries(popupJourney({ ...view(), content: { popupOptions } }).map(item => [item.target, item.enabled]));
    expect(enabled({ postDownsell: false })).toMatchObject({ post: true, 'post-wheel': false, 'post-downsell': false, 'post-final': true });
    // The last discount arrives with the second email.
    expect(enabled({ postEmails: false })).toMatchObject({ 'post-wheel': true, 'post-final': false });
    expect(enabled({ postFinal: false })['post-final']).toBe(false);
  });
  it('honors disabled steps and triggers while keeping the existing funnel limits', () => {
    const noWheel = { ...offer, content: { popupOptions: { postDownsell: false } } };
    expect(canSpin(noWheel)).toBe(false);
    expect(claimReopen(noWheel, initialFunnel(), 'mouse')).toBeNull();
    const noReturn = { ...offer, content: { popupOptions: { postOnReturn: false } } };
    expect(claimReopen(noReturn, initialFunnel(), 'visibility')).toBeNull();
    expect(claimReopen(noReturn, initialFunnel(), 'mouse')).not.toBeNull();
  });
  it('keeps the downsell and thank-you labels fixed, and only the options in the checkout document', () => {
    expect(backPopupConfig({ downsell: { modalTitle: 'Oferta anterior' } }).modalTitle).toBe(backPopupConfig().modalTitle);
    const saved = { postLabels: { paidTitle: 'Listo', linksSubtitle: '' }, backPopup: { modalTitle: '', modalSubtitle: '' }, popupOptions: { postOnExit: false } };
    const content = normalizeCheckout(saved);
    expect(content.popupOptions).toEqual({ postOnExit: false });
    for (const key of ['postLabels', 'backPopup']) expect(content).not.toHaveProperty(key);
    // Labels an older checkout saved are not read: none of them changes what the page says.
    expect(postLabels(saved)).toEqual(postLabels());
    expect(postLabels(saved).paidTitle).not.toBe('Listo');
    expect(backPopupConfig({ content: saved }).modalSubtitle).toBe(backPopupConfig().modalSubtitle);
    expect(backPopupConfig({ content: saved }).modalTitle).toBe('Wait! We have a gift for you 🎁');
  });
});

describe('thank-you downloads', async () => {
  const { isDownloadable, downloadName } = await import('../shared/download.js');
  it('offers a download for files and keeps pages as links only', () => {
    expect(isDownloadable({ kind: 'file', url: 'https://example.com/x' })).toBe(true);
    expect(isDownloadable({ kind: 'link', url: 'https://example.com/book.pdf' })).toBe(false);
    expect(isDownloadable({ url: 'https://happy-cat-123.convex.cloud/api/storage/abc-123' })).toBe(true);
    expect(isDownloadable({ url: 'https://cdn.example.com/ebook.PDF?token=1' })).toBe(true);
    expect(isDownloadable({ url: 'https://site.example.com/a/prompt-builder' })).toBe(false);
    expect(isDownloadable({ url: 'not a url' })).toBe(false);
  });
  it('names the saved file after the deliverable with the right extension', () => {
    expect(downloadName('Educación, Formación y Tecnología', 'application/pdf')).toBe('Educacion-Formacion-y-Tecnologia.pdf');
    expect(downloadName('Guide', '', 'https://cdn.example.com/files/guide.EPUB')).toBe('Guide.epub');
    expect(downloadName('book.pdf', 'application/pdf')).toBe('book.pdf');
    expect(downloadName('', 'application/zip')).toBe('download.zip');
  });
  it('has default texts for the celebration and the download button', () => {
    const labels = postLabels();
    expect(labels.celebrationTitle).toBeTruthy();
    expect(labels.celebrationText).toContain('{producto}');
    expect(labels.download).toBeTruthy();
  });
});

describe('thank-you delivery order', async () => {
  const { groupDeliveries } = await import('../shared/delivery-groups.js');
  it('puts the main product first, then free bonuses, then added products', () => {
    const links = [
      { productName: 'Upsell', role: 'upsell' }, { productName: 'Bonus', role: 'bonus' },
      { productName: 'After purchase', role: 'post_purchase' }, { productName: 'Book', role: 'main' }, { productName: 'Book PDF', role: 'main' },
    ];
    expect(groupDeliveries(links).map(group => [group.key, group.links.map(link => link.productName)])).toEqual([
      ['main', ['Book', 'Book PDF']], ['bonus', ['Bonus']], ['extras', ['Upsell', 'After purchase']],
    ]);
  });
  it('keeps old orders without roles as one list and handles empty orders', () => {
    expect(groupDeliveries([{ productName: 'A' }, { productName: 'B' }])).toEqual([{ key: 'all', links: [{ productName: 'A' }, { productName: 'B' }] }]);
    expect(groupDeliveries([])).toEqual([]);
  });
});

describe('delivery email', async () => {
  const { deliveryEmail } = await import('../convex/lib/email_templates.ts');
  const base = {
    status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Ateneo', buyer: { email: 'a@example.com', name: '' },
    currency: 'USD', total: 2700, charged: null, reviewReason: 'amount', paymentIntentId: '',
    items: [{ name: 'Bonus site', role: 'bonus', price: 0 }, { name: 'Ebook', role: 'main', price: 2000 }, { name: 'Extra', role: 'upsell', price: 700 }],
    deliveries: [
      { productName: 'Bonus site', title: 'Prompt builder', url: 'https://site.example.com/a/prompt-builder', kind: 'link', role: 'bonus' },
      { productName: 'Ebook', title: 'PDF', url: 'https://files.example.com/book.pdf', kind: 'file', role: 'main', coverUrl: 'https://files.example.com/cover.jpg' },
      { productName: 'Extra', title: 'Workbook', url: 'https://files.example.com/extra.pdf', kind: 'file', role: 'upsell' },
    ],
  };
  it('orders the library like the page and names web deliverables as a site', () => {
    const { html, text, subject } = deliveryEmail(base);
    expect(subject).toBe('Your access to Ateneo');
    expect(html.indexOf('Ebook')).toBeLessThan(html.indexOf('Bonus site'));
    expect(html.indexOf('Bonus site')).toBeLessThan(html.indexOf('Workbook'));
    expect(html).toContain('https://files.example.com/cover.jpg');
    expect(html).toContain('Web portal');
    expect(html).toContain('Visit site');
    expect(text).toContain('Bonus site · Prompt builder (Free) [Web portal]: https://site.example.com/a/prompt-builder');
    expect(text).toContain('Total paid: $27.00');
    expect(text).toMatch(/^Thank you for your purchase!\n\nHi,\nYour payment is confirmed/);
    expect(text.indexOf('Ebook: $20.00')).toBeLessThan(text.indexOf('Bonus site: Free'));
  });
  it.each([['ru', 'Здравствуйте!'], ['ro', 'Bună ziua,'], ['hy', 'Բարև ձեզ։']])('leaves no loose comma in the greeting of an order without a name in %s', (language, greeting) => {
    expect(deliveryEmail({ ...base, presentation: { language } }).text).toContain(`\n\n${greeting}\n`);
  });
  it('uses the texts of the store language and the checkout color, and escapes buyer data', () => {
    const { html, subject } = deliveryEmail({ ...base, buyer: { email: 'a@example.com', name: '<b>Ana</b>' }, presentation: { accentColor: '#2f6fed', language: 'es', postLabels: { emailSubject: 'Tus accesos de {tienda}' } } });
    expect(subject).toBe('Tu acceso a Ateneo');
    expect(html).toContain('¡Gracias por tu compra!');
    expect(html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(html).not.toContain('<b>Ana</b>');
    expect(html.toLowerCase()).toContain('#2f6fed');
  });
});

describe('thank-you texts in the store’s language', () => {
  it('fills the spam notice with the store’s email in every language', () => {
    for (const code of STORE_LANGUAGE_CODES) expect(spamNotice(code, 'ventas@example.com')).toContain('**ventas@example.com**');
  });

  it('always uses the store language for thank-you labels', () => {
    expect(postLabels({}, 'es')).toMatchObject({ celebrationTitle: '¡Felicidades!', paidEyebrow: 'Compra confirmada', supportLink: 'Contactar a soporte' });
    expect(postLabels({ language: 'pt' }).paidTitle).toBe('Obrigado pela sua compra!');
    expect(postLabels({ language: 'lt' })).toMatchObject({ paidTitle: 'Ačiū, kad pirkote!', celebrationText: 'Ką tik įsigijote: {producto}' });
    // A label saved with the checkout is ignored, rewritten or emptied: the store's language has every one.
    const overridden = postLabels({ language: 'es', postLabels: { paidTitle: 'Listo, ya es tuyo', open: '  ' } });
    expect(overridden).toEqual(postLabels({}, 'es'));
    expect(overridden.paidTitle).not.toBe('Listo, ya es tuyo');
    expect(overridden.open).toBe('Abrir');
    expect(postLabels({}).celebrationTitle).toBe('Congratulations!');
    expect(postLabels({}, 'xx').celebrationTitle).toBe('Congratulations!');
    expect(spamNotice('', 'a@example.com')).toMatch(/^Can’t find your email\?/);
    expect(spamNotice('es', 'a@example.com')).toMatch(/^¿No encuentras el email\?/);
  });
});
