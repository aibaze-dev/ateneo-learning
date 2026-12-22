import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PostPurchasePitch } from '../src/storefront/PostPurchasePage.jsx';
import PostPurchaseOfferCard from '../src/storefront/PostPurchaseOfferCard.jsx';
import { visitorPrices } from '../src/storefront/visitor-prices.js';
import { wheelCopy } from '../shared/purchase-copy.js';
import { LOCALES } from '../shared/locales/index.js';

const offer = { name: 'Recetas', price: 2700, downsellPrice: 1890, downsellPercent: 30, content: { language: 'es' } };
const money = amount => `$${(amount / 100).toFixed(2)}`;
money.named = amount => `${money(amount)} USD`;
const pitch = props => renderToStaticMarkup(createElement(PostPurchasePitch, { offer, money, ...props }));

describe('post-purchase wheel', () => {
  it('only offers the spin while the discount is locked, keeping the full price available without a wheel', () => {
    const before = pitch();
    expect(before).toContain(wheelCopy('es').spin);
    expect(before).toContain(offer.name);
    expect(before).not.toContain(money(offer.price));
    expect(before.match(/<button /g)).toHaveLength(1);
    const full = pitch({ showWheel: false });
    expect(full).toContain(money(offer.price));
    expect(full).not.toContain(wheelCopy('es').spin);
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
    for (const html of [pitch({ stage }), dialog]) {
      expect(html).toContain('30% OFF');
      expect(html).toContain(wheelCopy('es').saved);
      expect(html).toContain('Sí, pagar solo $18.90 USD');
      expect(html).not.toContain(wheelCopy('es').spin);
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

  it('omits the comparison if both amounts round to the same local price', () => {
    const { money } = visitorPrices({ currency: 'EUR', rate: 0.92 });
    expect(render({}, { offer: { ...offer, compareAtPrice: 2701 }, money })).not.toContain('<del');
  });

  it('confirms the purchase and presents a separate full-price offer with an immediate opt-out', () => {
    const html = render();
    expect(html).toContain('>1</span>Compra confirmada');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('>2</span>Oferta especial');
    expect(html).toContain('¡Llévate también «<span>Recetas</span>»!');
    expect(html).toContain(money.named(offer.price));
    expect(html).not.toContain('<del');
    expect(html).toContain('Sí, lo quiero ahora');
    expect(html).toContain('Pago único · Sin suscripción');
    expect(html).toContain('Es un cobro aparte.');
    expect(html).toContain('No, gracias');
    expect(render({ postOptions: { showPaymentNote: false } })).not.toMatch(/Pago único|Es un cobro aparte/);
    expect(render({}, { busy: true })).not.toContain('Sí, lo quiero ahora');
  });

  it('puts the product in its localized headline and uses the store language for the action', () => {
    for (const [language, { post }] of Object.entries(LOCALES)) {
      const text = render({ language }).replace(/<[^>]+>/g, '');
      expect(post.introTitle.match(/{producto}/g)).toHaveLength(1);
      expect(text).toContain(post.introTitle.replace('{producto}', offer.name));
      expect(text).toContain(post.introCta);
    }
  });

  it('pairs the description with the product cover below either a photo or a video', () => {
    const product = { ...offer, coverUrl: '/cover.webp', description: 'Cocina en casa' };
    const video = { enabled: true, url: 'https://example.com/reel.mp4' };
    for (const postPurchaseVideo of [undefined, video]) {
      const content = { ...offer.content, postPurchaseVideo };
      const html = render({}, { offer: { ...product, content } });
      expect(html).toMatch(/class="offer-intro-summary"><img [^>]*src="\/cover.webp"[^>]*><p [^>]*>Cocina en casa/);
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
