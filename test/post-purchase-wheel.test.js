import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PostPurchasePitch } from '../src/storefront/PostPurchasePage.jsx';
import PostPurchaseOfferCard from '../src/storefront/PostPurchaseOfferCard.jsx';
import { visitorPrices } from '../src/storefront/visitor-prices.js';
import { wheelCopy } from '../shared/purchase-copy.js';
import { LOCALES } from '../shared/locales/index.js';
import { localizeContent, sourceKey } from '../shared/localize.js';

const offer = { name: 'Recetas', price: 2700, downsellPrice: 1890, downsellPercent: 30, content: { language: 'es' } };
const money = amount => `$${(amount / 100).toFixed(2)}`;
money.named = amount => `${money(amount)} USD`;
const pitch = props => renderToStaticMarkup(createElement(PostPurchasePitch, { offer, money, ...props }));

describe('post-purchase wheel', () => {
  it('only offers the spin while the discount is locked, keeping the full price available without a wheel', () => {
    const before = pitch();
    expect(before).toContain(wheelCopy('es').reveal);
    expect(before).toContain(offer.name);
    expect(before).not.toContain(money(offer.price));
    expect(before.match(/<button /g)).toHaveLength(1);
    const full = pitch({ showWheel: false });
    expect(full).toContain(money(offer.price));
    expect(full).not.toContain(wheelCopy('es').reveal);
  });

  it('keeps the chosen media on the page before and after the spin', () => {
    const cover = { ...offer, coverUrl: '/cover.webp' };
    const video = { ...cover, content: { ...offer.content, postPurchaseVideo: { enabled: true, url: 'https://example.com/intro.mp4' } } };
    for (const stage of ['offer', 'downsell']) {
      const photo = pitch({ offer: cover, stage });
      expect(photo).toContain('offer-pitch-cover');
      expect(photo).toContain('wheel-media');
      const page = pitch({ offer: video, stage });
      expect(page).toContain('wheel-media');
      expect(page.match(/<video /g)).toHaveLength(1);
      expect(page).not.toMatch(/autoplay/i);
    }
    expect(pitch({ offer: video, showVideo: false, showWheel: false })).not.toContain('<video');
    expect(pitch({ offer: cover, showWheel: false })).toContain('offer-pitch-cover');
    expect(pitch({ offer: video, showWheel: false })).toContain('<video');
  });

  it('uses the same saved prize and formatted payment amount on the page and in the dialog', () => {
    const stage = 'downsell';
    const dialog = renderToStaticMarkup(createElement(PostPurchaseOfferCard, { offer, stage, won: true, money }));
    const page = pitch({ stage });
    expect(page).toContain(wheelCopy('es').saved);
    expect(dialog).toContain(wheelCopy('es').applied);
    for (const html of [page, dialog]) {
      expect(html).toContain(wheelCopy('es').won);
      expect(html).toContain('30% OFF');
      expect(html).toContain(money.named(offer.downsellPrice));
      expect(html).toContain(LOCALES.es.sections.postPurchase.downsellCtaText);
      expect(html).not.toContain(wheelCopy('es').reveal);
    }
  });

  it('keeps the prize and price when the seller hides the discount label', () => {
    const props = { stage: 'downsell', offer: { ...offer, content: { language: 'es', postOptions: { showDiscount: false } } } };
    const dialog = renderToStaticMarkup(createElement(PostPurchaseOfferCard, { ...props, won: true, money }));
    for (const html of [pitch(props), dialog]) {
      expect(html).not.toContain(wheelCopy('es').won);
      expect(html).toContain('30% OFF');
      expect(html).toContain(money.named(offer.downsellPrice));
    }
  });
});

describe('first post-purchase dialog', () => {
  const render = (content, props) => renderToStaticMarkup(createElement(PostPurchaseOfferCard, {
    stage: 'offer', money, canPurchase: true, deadline: Date.now() + 300000,
    offer: { ...offer, coverUrl: '/cover.webp', content: { ...offer.content, ...content } },
    ...props,
  }));

  it('shows the market reference until a discount replaces it with the initial selling price', () => {
    const product = { ...offer, compareAtPrice: 5900, finalPrice: 1620, finalPercent: 40 };
    for (const [stage, reference, price] of [['offer', 5900, 2700], ['downsell', 2700, 1890], ['final', 2700, 1620]]) {
      const props = { offer: product, stage };
      for (const html of [pitch({ ...props, showWheel: false }), render({}, props), render({}, { ...props, payment: 'Stripe' })]) {
        expect(html).toContain('>' + money(reference) + '</del>');
        expect(html).toContain(money.named(price));
        if (stage !== 'offer') expect(html).not.toContain(money(5900));
      }
    }
  });

  it.each([
    ['offer', null, '$28.00', '$19.00 USD'],
    ['downsell', null, '$5.70', '$13.30 USD'],
    ['final', null, '$7.60', '$11.40 USD'],
    ['downsell', { currency: 'COP', rate: 4100 }, '$ 23.370', '$ 54.530 COP'],
    ['downsell', { currency: 'MXN', rate: 19.8847 }, '$113', '$264 MXN'],
  ])('advertises only the difference between the displayed prices for %s in %j', (stage, local, saving, total) => {
    const product = { ...offer, price: 1900, compareAtPrice: 4700, downsellPrice: 1330, finalPrice: 1140, finalPercent: 40 };
    const props = { offer: product, stage, money: visitorPrices(local).money, showWheel: false };
    for (const html of [render({}, props), pitch(props), render({}, { ...props, won: true })]) {
      expect(html.match(/post-savings/g)).toHaveLength(1);
      const normalized = html.replace(/\s/g, ' ');
      expect(normalized).toContain('Ahorras ' + saving);
      expect(normalized).toContain(total);
    }
    const hidden = { ...props, offer: { ...product, content: { ...offer.content, postOptions: { showDiscount: false } } } };
    for (const html of [render({}, hidden), pitch(hidden), render({}, { ...props, payment: 'Stripe' }), render({}, { ...props, money })]) {
      expect(html).not.toContain('post-savings');
    }
  });

  it('keeps both the savings and the charge in USD when the local amount exceeds the limit', () => {
    const props = { offer: { ...offer, price: 100_000, compareAtPrice: 150_000 }, money: visitorPrices({ currency: 'ARS', rate: 1065.5 }).money };
    for (const html of [render({}, props), pitch({ ...props, showWheel: false })]) {
      expect(html).toContain('Ahorras $500.00');
      expect(html).toContain('$1,000.00 USD');
    }
  });

  it('omits the comparison if both amounts round to the same local price', () => {
    const { money } = visitorPrices({ currency: 'EUR', rate: 0.92 });
    const props = { offer: { ...offer, compareAtPrice: 2701 }, money };
    for (const html of [render({}, props), pitch({ ...props, showWheel: false })]) {
      expect(html).not.toContain('<del');
      expect(html).not.toContain(LOCALES.es.post.specialPrice);
      expect(html).not.toContain('post-savings');
    }
  });

  it('confirms the purchase and presents a separate full-price offer with an immediate opt-out', () => {
    const html = render();
    expect(html).toContain('>1</span>Compra confirmada');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('>2</span>Oferta desbloqueada');
    expect(html).toContain('¡Espera! También puedes llevarte <span>Recetas</span>');
    expect(html).toContain(money.named(offer.price));
    expect(html).not.toContain('<del');
    expect(html).toContain('Sí, quiero sumarlo a mi pedido');
    expect(html).toContain('Pago único · Sin suscripción');
    expect(html).toContain('Es un cobro aparte.');
    expect(html).toContain('No, gracias');
    expect(render({ postOptions: { showPaymentNote: false } })).not.toMatch(/Pago único|Es un cobro aparte/);
    expect(render({}, { busy: true })).not.toContain('Sí, quiero sumarlo a mi pedido');
  });

  it('shows one stage label only for the visible offer, never in the payment summary', () => {
    const { post, wheel } = LOCALES.es;
    const labels = [post.specialPrice, wheel.won, post.lastChance];
    const product = { ...offer, compareAtPrice: 5900, finalPrice: 1620, finalPercent: 40 };
    expect(pitch({ offer: product })).not.toContain(post.specialPrice);
    for (const [stage, label] of [['offer', post.specialPrice], ['downsell', wheel.won], ['final', post.lastChance]]) {
      const props = { offer: { ...product, stage }, stage, showWheel: false };
      const hidden = { ...props, offer: { ...props.offer, content: { language: 'es', postOptions: { showDiscount: false } } } };
      for (const html of [pitch(props), render({}, props)]) {
        expect(labels.filter(text => html.includes(text))).toEqual([label]);
        expect(html.split(label)).toHaveLength(2);
      }
      for (const html of [pitch(hidden), render({}, hidden), render({}, { ...props, payment: 'Stripe' })]) {
        expect(labels.filter(text => html.includes(text))).toEqual([]);
      }
    }
    const upgraded = render({}, { offer: product, stage: 'final', won: true });
    expect(upgraded).toContain(post.lastChance);
    expect(upgraded).not.toContain(wheel.won);
  });

  it('keeps only the first three benefit titles in sales dialogs and all details on the page', () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ title: `Beneficio ${i}`, description: `Detalle ${i}` }));
    const content = { language: 'es', postPurchaseBenefits: { enabled: true, items } };
    for (const stage of ['offer', 'downsell', 'final']) {
      const html = render(content, { stage });
      expect(html.match(/Beneficio \d/g)).toEqual(items.slice(0, 3).map(item => item.title));
      expect(html).not.toContain('Detalle 0');
      expect(render(content, { stage, payment: 'Stripe' })).not.toContain('Beneficio 0');
    }
    expect(render(content, { stage: 'downsell', won: true })).not.toContain('Beneficio 0');
    const page = pitch({ offer: { ...offer, content } });
    expect(page.match(/Detalle \d/g)).toEqual(items.map(item => item.description));
    const texts = new Map(items.flatMap(item => Object.values(item)).slice(0, -1).map(text => [sourceKey(text), text]));
    const pending = localizeContent(content, { source: 'es', texts, media: new Map() });
    for (const empty of [pending, { postPurchaseBenefits: { enabled: false, items } }, { postPurchaseBenefits: { enabled: true, items: [] } }]) {
      expect(render(empty)).not.toContain('offer-intro-details');
      expect(pitch({ offer: { ...offer, content: empty } })).not.toContain('offer-pitch-benefits');
    }
  });

  it('preserves custom section titles and recognizes published defaults without changing the editor', () => {
    for (const title of [undefined, LOCALES.en.sections.postPurchaseBenefits.title, LOCALES.es.sections.postPurchaseBenefits.title, 'Mis recetas favoritas']) {
      const content = { language: 'es', postPurchaseBenefits: { enabled: true, title, subtitle: 'Para compartir', items: [{ title: 'Menús' }] } };
      const html = pitch({ offer: { ...offer, content } });
      expect(html).toContain(title === 'Mis recetas favoritas' ? title : LOCALES.es.post.pageBenefitsTitle);
      expect(html).toContain('Para compartir');
      expect(render(content)).toContain(LOCALES.es.post.benefitsTitle);
      expect(content.postPurchaseBenefits.title).toBe(title);
    }
  });

  it('uses the same localized one-click action in the dialog and on the wheel, with the total separate', () => {
    for (const [language, { post }] of Object.entries(LOCALES)) {
      const product = { ...offer, finalPrice: 1620, finalPercent: 40, content: { language } };
      for (const [stage, won, price] of [['offer', false, 2700], ['downsell', true, 1890], ['final', false, 1620]]) {
        const quick = { label: money.named(price) + ' · VISA •••• 4242', other: 'Other' };
        const html = render({}, { offer: product, stage, won, quick });
        const action = stage === 'offer' ? post.quickBuy : post.quickBuyDiscount;
        expect(html, language).toContain('data-clarity-mask="true">' + action + '</span>');
        expect(html, language).not.toMatch(/VISA|4242|••••/);
        expect(html.split(money.named(price)), language).toHaveLength(2);
        expect(html.indexOf(money.named(price))).toBeLessThan(html.indexOf('class="offer-actions'));
        if (won) {
          const page = pitch({ offer: product, stage, quick });
          expect(page, language).toContain('data-clarity-mask="true">' + action + '</span>');
          expect(page, language).not.toMatch(/VISA|4242|••••/);
          expect(page.split(money.named(price)), language).toHaveLength(2);
        }
      }
    }
  });

  it('only promises one-click purchase with an available card and visible trust signals', () => {
    const quick = { label: 'VISA •••• 4242', other: 'Otro' };
    for (const changes of [{ quick }, { quick, busy: true }, { quick, canPurchase: false }, { quick: { ...quick, pending: true } }, {}]) {
      const props = { stage: 'downsell', canPurchase: true, ...changes };
      for (const html of [pitch(props), render({}, props)]) {
        expect(html.includes(LOCALES.es.post.quickAccess)).toBe(changes.quick === quick && !changes.busy && props.canPurchase);
      }
    }
    expect(render({ postOptions: { showTrust: false } }, { quick })).not.toContain(LOCALES.es.post.quickAccess);
  });

  it('uses each catalog directly for the headline, action and wheel invitation', () => {
    const plain = html => html.replace(/<[^>]+>/g, '').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
    for (const [language, { post, sections, wheel }] of Object.entries(LOCALES)) {
      const text = plain(render({ language }));
      expect(post.introTitle.match(/{producto}/g)).toHaveLength(1);
      expect(text).toContain(post.introTitle.replace('{producto}', offer.name));
      expect(text).toContain(sections.postPurchase.ctaText);
      expect(wheel.text.match(/{producto}/g)).toHaveLength(1);
      const invitation = plain(pitch({ offer: { ...offer, content: { language } } }));
      expect(invitation).toContain(wheel.text.replace('{producto}', offer.name));
      expect(invitation).toContain(wheel.reveal);
      expect(wheel).not.toHaveProperty('pay');
      expect(post).not.toHaveProperty('introCta');
    }
  });

  it('keeps the description above the media and only adds a thumbnail for video', () => {
    const product = { ...offer, coverUrl: '/cover.webp', description: 'Cocina en casa' };
    const video = { enabled: true, url: 'https://example.com/reel.mp4' };
    for (const postPurchaseVideo of [undefined, video]) {
      const content = { ...offer.content, postPurchaseVideo };
      const html = render({}, { offer: { ...product, content } });
      expect(html.match(/<img /g)).toHaveLength(1);
      expect(html).toContain('Cocina en casa');
      expect(html.indexOf('Cocina en casa')).toBeLessThan(html.indexOf(postPurchaseVideo ? '<video ' : 'offer-intro-cover'));
      expect(html.includes('class="offer-intro-summary"><img')).toBe(Boolean(postPurchaseVideo));
      const hidden = render({}, { offer: { ...product, content: { ...content, postOptions: { showCover: false } } } });
      expect(hidden).toContain('Cocina en casa');
      expect(hidden).not.toContain('/cover.webp');
    }
    expect(render().match(/<img /g)).toHaveLength(1);
  });

  it('uses a large cover unless a video takes its place, and respects hidden covers', () => {
    const cover = render();
    expect(cover).toContain('offer-intro-cover');
    expect(cover).toContain('offer-buy-pulse');
    expect(cover).toContain('role="timer"');
    expect(render({ postOptions: { showCover: false } })).not.toContain('/cover.webp');
    const reel = render({ postPurchaseVideo: { enabled: true, url: 'https://example.com/reel.mp4', format: 'reel' } });
    expect(reel).toContain('data-portrait="true"');
    expect(reel).toMatch(/<video [^>]*autoPlay=""/i);
    expect(reel).not.toMatch(/<video [^>]*muted/i);
    expect(reel).not.toContain('offer-intro-cover');
  });

  it('requests audible autoplay from embedded players only in the popup', () => {
    for (const url of ['https://youtu.be/dQw4w9WgXcQ', 'https://vimeo.com/123456789']) {
      const content = { postPurchaseVideo: { enabled: true, url } };
      expect(render(content)).toMatch(/autoplay=1&amp;mute(?:d)?=0/);
      expect(render(content, { showVideo: false })).not.toContain('<iframe');
      expect(pitch({ offer: { ...offer, content } })).not.toContain('autoplay=1');
    }
  });

  it('returns to the compact summary without animation or a timer for payment', () => {
    const payment = render({}, { payment: createElement('form') });
    expect(payment).toContain('<form');
    expect(payment).toContain('/cover.webp');
    expect(payment).not.toMatch(/offer-intro|offer-buy-pulse|role="timer"/);
  });
});
