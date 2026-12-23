import { describe, it, expect, vi, afterEach } from 'vitest';
import { claimExitIntent, exitIntentCopy, claimSessionExit, canShowExit, leftDocument } from '../src/storefront/exit-intent.js';
import { visitorPrices } from '../src/storefront/visitor-prices.js';

const money = amount => `$${amount / 100}`;
const view = (offer = {}, content = {}) => ({
  offer: { main: { name: 'Guía de inversión', price: 2700 }, bonuses: [], ...offer },
  content: { guarantee: { enabled: true, text: '' }, ...content },
});
afterEach(() => vi.unstubAllGlobals());

describe('exit intent copy', () => {
  it('includes lifetime protection without promising absent savings or bonuses', () => {
    const copy = exitIntentCopy(view(), money);
    expect(copy).toMatchObject({ emoji: '👋', title: 'Before you go', button: 'Return to checkout', closing: 'Lifetime money-back guarantee' });
    expect(copy.intro).toContain('Guía de inversión');
    expect(copy.bullets).toEqual(['Get the e-book as soon as your payment is confirmed', 'One-time payment', 'Secure checkout']);
    expect(JSON.stringify(copy)).not.toMatch(/sav(e|ings)|bonus|\$/i);
  });
  it('uses the store language for the discount button', () => {
    expect(exitIntentCopy({ ...view(), store: { language: 'pt' } }, money).discountButton).toBe('Não, quero um desconto');
    expect(exitIntentCopy(view(), money).discountButton).toBe('No, I want a discount');
  });

  it('rounds each reference like the order summary before advertising savings', () => {
    const { money: local } = visitorPrices({ currency: 'EUR', rate: 1 });
    const main = { name: 'Manual', price: 1390, compareAtPrice: 1399 };
    expect(exitIntentCopy(view({ main }), local).bullets.join(' ')).not.toContain('Save');
    const withBonus = view({ main, bonuses: [{ name: 'Guía', referenceValue: 299 }] });
    expect(exitIntentCopy(withBonus, local).bullets).toContain(`Save ${local(200)} (13% off the regular value)`);
  });

  it('uses real bonuses and savings, ignoring legacy guarantee limits', () => {
    const full = view(
      { main: { name: 'Guía', price: 2700, compareAtPrice: 5400 }, bonuses: [{ name: 'Plantillas', referenceValue: 2700 }, { name: 'Checklist' }] },
      { guarantee: { enabled: true, text: 'Devolución total.', days: 7 } },
    );
    const copy = exitIntentCopy(full, money);
    expect(copy.bullets).toEqual(['Get the e-book as soon as your payment is confirmed', 'Get 2 free bonuses', 'Save $54 (67% off the regular value)', 'One-time payment']);
    expect(copy.closing).toBe('Lifetime money-back guarantee');
    expect(copy.button).toBe('Return to checkout');
    const hidden = exitIntentCopy(view({}, { guarantee: { enabled: false, text: 'Devolución total.', days: 7 } }), money);
    expect(hidden.closing).toBe(copy.closing);
    expect(exitIntentCopy({ ...full, store: { language: 'es' } }, money).closing).toMatch(/de por vida/);
    expect(exitIntentCopy(view({ bonuses: [{ name: 'Plantillas' }] }), money).bullets[1]).toBe('Get Plantillas as a free bonus');
  });
});

describe('exit intent trigger', () => {
  const viewport = { innerWidth: 1200, innerHeight: 800 };
  const leave = (clientX, clientY, extra = {}) => ({ pointerType: 'mouse', relatedTarget: null, clientX, clientY, ...extra });
  it('fires for a mouse leaving through any edge', () => {
    for (const [x, y] of [[600, -3], [600, 803], [-2, 400], [1204, 400], [0, 400], [600, 0]]) expect(leftDocument(leave(x, y), viewport)).toBe(true);
  });
  it('ignores moves inside the page, into other elements and touch or pen pointers', () => {
    expect(leftDocument(leave(600, 400), viewport)).toBe(false);
    expect(leftDocument(leave(600, -3, { relatedTarget: {} }), viewport)).toBe(false);
    expect(leftDocument(leave(600, -3, { pointerType: 'touch' }), viewport)).toBe(false);
    expect(leftDocument(leave(600, -3, { pointerType: 'pen' }), viewport)).toBe(false);
  });
});

describe('exit intent cooldown', () => {
  it('allows the first appearance immediately and ignores events until 10s since the last appearance', () => {
    const scope = 'cooldown-boundary';
    expect(claimExitIntent(scope, 0)).toBe(true);
    expect(claimExitIntent(scope, 0)).toBe(false);
    expect(claimExitIntent(scope, 5_000)).toBe(false);
    expect(claimExitIntent(scope, 9_999)).toBe(false);
    expect(claimExitIntent(scope, 10_000)).toBe(true);
    expect(claimExitIntent(scope, 19_999)).toBe(false);
    expect(claimExitIntent(scope, 20_000)).toBe(true);
  });
  it('shares the cooldown for the same store while keeping other stores independent', () => {
    expect(claimExitIntent('cooldown-store-a', 100)).toBe(true);
    expect(claimExitIntent('cooldown-store-a', 200)).toBe(false);
    expect(claimExitIntent('cooldown-store-b', 200)).toBe(true);
  });
});

describe('exit intent session', () => {
  it('shows up to twice per tab in each store and reads saved counts after a reload', () => {
    const store = new Map([['exit-intent:v2:prior:checkout', '1']]);
    vi.stubGlobal('window', { sessionStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) } });
    expect(claimSessionExit('test')).toBe(true);
    expect(canShowExit('test')).toBe(true);
    expect(claimSessionExit('test')).toBe(true);
    expect(claimSessionExit('test')).toBe(false);
    expect(store.get('exit-intent:v2:test:checkout')).toBe('2');
    expect(claimSessionExit('prior')).toBe(true);
    expect(canShowExit('prior')).toBe(false);
  });
  it('keeps the limit in memory when storage is blocked', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.stubGlobal('window', { sessionStorage: { getItem: blocked, setItem: blocked } });
    expect(claimSessionExit('blocked')).toBe(true);
    expect(claimSessionExit('blocked')).toBe(true);
    expect(canShowExit('blocked')).toBe(false);
  });
});
