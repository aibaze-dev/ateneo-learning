import { afterEach, describe, expect, it, vi } from 'vitest';

// A page where Meta's script is already present: `fbq` only records its calls.
async function page() {
  vi.resetModules();
  const fbq = vi.fn();
  const stored = new Map();
  vi.stubGlobal('window', { fbq });
  vi.stubGlobal('sessionStorage', { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) });
  return { fbq, ...await import('../src/lib/pixel.js') };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Meta Pixel events', () => {
  it('sends each event to every pixel of the store and initialises each pixel once', async () => {
    const { fbq, trackPageView, trackInitiateCheckout } = await page();
    trackPageView(['11111', '22222']);
    trackInitiateCheckout(['11111', '22222'], 'cs_1', { value: 27, currency: 'USD' });
    const view = fbq.mock.calls[1][4];
    const checkout = fbq.mock.calls[4][4];
    expect(view.eventID).toMatch(/.+/);
    expect(checkout.eventID).toMatch(/.+/);
    expect(checkout.eventID).not.toBe(view.eventID);
    expect(checkout.eventID).not.toContain('cs_1');
    expect(fbq.mock.calls).toEqual([
      ['init', '11111'], ['trackSingle', '11111', 'PageView', {}, view],
      ['init', '22222'], ['trackSingle', '22222', 'PageView', {}, view],
      ['trackSingle', '11111', 'InitiateCheckout', { value: 27, currency: 'USD' }, checkout],
      ['trackSingle', '22222', 'InitiateCheckout', { value: 27, currency: 'USD' }, checkout],
    ]);
  });

  it('sends a page view once per pixel and screen, refreshing the ID on reload', async () => {
    const { fbq, trackPageView } = await page();
    const views = () => fbq.mock.calls.filter(call => call[2] === 'PageView').map(call => call[1]);
    trackPageView(['11111']);
    trackPageView(['11111']);
    expect(views()).toEqual(['11111']);
    // A pixel added while the page is open gets its own; the first one is not repeated.
    trackPageView(['11111', '22222']);
    expect(views()).toEqual(['11111', '22222']);
    trackPageView(undefined);
    expect(views()).toEqual(['11111', '22222']);
    const firstId = fbq.mock.calls[1][4].eventID;
    expect(fbq.mock.calls[3][4].eventID).toBe(firstId);
    const reload = await page();
    reload.trackPageView(['11111']);
    expect(reload.fbq.mock.calls[1][4].eventID).not.toBe(firstId);
  });

  it('counts retries once per pixel and gives a separate checkout flow a new ID', async () => {
    const { fbq, trackInitiateCheckout } = await page();
    const params = { value: 27, currency: 'USD' };
    trackInitiateCheckout(['11111'], 'cs_1', params);
    trackInitiateCheckout(['11111', '22222'], 'cs_1', params);
    trackInitiateCheckout(['11111'], 'cs_2', params);
    trackInitiateCheckout(['11111'], 'cs_1', params);
    const events = fbq.mock.calls.filter(call => call[2] === 'InitiateCheckout');
    expect(events.map(call => call[1])).toEqual(['11111', '22222', '11111']);
    expect(events[1][4].eventID).toBe(events[0][4].eventID);
    expect(events[2][4].eventID).not.toBe(events[0][4].eventID);
  });

  it('distinguishes screens and records payment details once per flow without exposing them', async () => {
    const { fbq, trackPageView, trackViewContent, trackPaymentInfo } = await page();
    const ids = ['11111'];
    trackPageView(ids, 'quiz');
    trackViewContent(ids, 'result');
    trackViewContent(ids, 'result');
    trackPageView(ids, 'checkout');
    const change = (complete, empty, post = false) => trackPaymentInfo(ids, post ? 'second' : 'first',
      post ? 1000 : 2700, post ? 'JPY' : 'USD', post, { complete, empty, value: { name: 'private' } });
    change(false, false);
    change(true, true);
    expect(fbq.mock.calls).toHaveLength(4);
    change(true, false);
    change(true, false);
    change(true, false, true);
    const events = fbq.mock.calls.filter(call => call[0] === 'trackSingle');
    expect(events.map(call => call[2])).toEqual(['PageView', 'ViewContent', 'PageView', 'AddPaymentInfo', 'AddPaymentInfo']);
    expect(events.slice(-2).map(call => call[3])).toEqual([
      { value: 27, currency: 'USD', purchase_type: 'main' },
      { value: 1000, currency: 'JPY', purchase_type: 'upsell' },
    ]);
    expect(new Set(events.map(call => call[4].eventID)).size).toBe(events.length);
  });

  it('only reads existing Meta cookies for configured offers and tolerates blocked storage', async () => {
    const { metaArgs } = await page();
    const fbp = 'fb.1.1710000000000.1234';
    const fbc = 'fb.1.1710000000000.xYz-12_3';
    vi.stubGlobal('document', { cookie: 'unrelated=secret; _fbp=' + fbp + '; _fbc=' + fbc });
    expect(metaArgs({})).toEqual({});
    expect(metaArgs({ metaCapi: true })).toEqual({ meta: { fbp, fbc } });
    vi.stubGlobal('document', { get cookie() { throw new Error('blocked'); } });
    expect(metaArgs({ metaCapi: true })).toEqual({ meta: {} });
  });

  it('a failed pixel cannot break checkout or block another pixel', async () => {
    vi.useFakeTimers();
    const { fbq, trackInitiateCheckout } = await page();
    fbq.mockImplementationOnce(() => { throw new Error('blocked'); });
    trackInitiateCheckout(['11111', '22222'], 'first', { value: 1, currency: 'USD' });
    expect(fbq.mock.calls.at(-1).slice(0, 3)).toEqual(['trackSingle', '22222', 'InitiateCheckout']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fbq.mock.calls.at(-1).slice(0, 3)).toEqual(['trackSingle', '11111', 'InitiateCheckout']);
    expect(fbq.mock.calls.at(-1)[4]).toEqual(fbq.mock.calls[2][4]);
  });

  it('waits for a working script before marking the purchase and retries a failed load once', async () => {
    vi.useFakeTimers();
    const { trackPixelOnce, pixelTracked } = await page();
    delete window.fbq;
    const scripts = [];
    vi.stubGlobal('document', { createElement: () => ({}), head: { appendChild: script => scripts.push(script) } });
    const purchase = trackPixelOnce('purchase', ['11111', '22222'], 'Purchase', {});
    expect(scripts).toHaveLength(1);
    scripts[0].onerror();
    await vi.advanceTimersByTimeAsync(1000);
    expect(scripts).toHaveLength(2);
    expect(pixelTracked('purchase')).toBe(false);
    const sdk = window.fbq.callMethod = vi.fn();
    scripts[1].onload();
    expect(await purchase).toEqual(['11111', '22222']);
    expect(pixelTracked('purchase')).toBe(true);
    expect(sdk.mock.calls.filter(([action]) => action === 'trackSingle')).toHaveLength(2);
  });

  it('acknowledges only successful pixels and retries missing ones with the same purchase ID', async () => {
    vi.useFakeTimers();
    const { fbq, reportPurchase, pixelTracked } = await page();
    const ids = ['11111', '22222'];
    const delivery = { purchaseEventId: 'purchase', purchasePixelIds: ids, total: 2700, currency: 'USD' };
    const claim = vi.fn().mockResolvedValueOnce(ids).mockResolvedValueOnce(['22222']);
    const finish = vi.fn();
    fbq.mockImplementation((action, id) => {
      if (id === '22222' && action === 'trackSingle') throw new Error('blocked');
    });
    const send = () => reportPurchase('cs_test', delivery, claim, finish);
    const first = send();
    await send();
    await vi.advanceTimersByTimeAsync(1000);
    await first;
    expect(claim).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith({ ...claim.mock.calls[0][0], sent: ['11111'] });
    expect(pixelTracked('purchase')).toBe(false);
    fbq.mockImplementation(() => {});
    await send();
    expect(finish).toHaveBeenLastCalledWith({ ...claim.mock.calls[1][0], sent: ['22222'] });
    expect(pixelTracked('purchase')).toBe(true);
    const events = fbq.mock.calls.filter(([action]) => action === 'trackSingle');
    expect(events.map(call => call[1])).toEqual(['11111', '22222', '22222', '22222']);
    expect(events.every(call => call[4].eventID === 'purchase')).toBe(true);
  });

  it('can acknowledge a purchase again after a lost response without repeating the event', async () => {
    const { fbq, reportPurchase } = await page();
    const delivery = { purchaseEventId: 'purchase', purchasePixelIds: ['11111'], total: 2700, currency: 'USD' };
    const claim = vi.fn().mockResolvedValue(['11111']);
    const finish = vi.fn().mockRejectedValueOnce(new Error('offline'));
    await reportPurchase('cs_test', delivery, claim, finish);
    await reportPurchase('cs_test', delivery, claim, finish);
    expect(finish).toHaveBeenCalledTimes(2);
    expect(finish).toHaveBeenLastCalledWith({ ...claim.mock.calls[1][0], sent: ['11111'] });
    expect(fbq.mock.calls.filter(([action]) => action === 'trackSingle')).toHaveLength(1);
  });

  it('refreshes late cookies, retries a failed update and stops on unmount', async () => {
    vi.useFakeTimers();
    const { watchMetaCookies } = await page();
    vi.stubGlobal('document', { cookie: '' });
    const update = vi.fn().mockRejectedValueOnce(new Error('offline'));
    const watcher = watchMetaCookies('cs_test', update);
    expect(update).not.toHaveBeenCalled();
    const fbp = 'fb.1.1710000000000.1234';
    const fbc = 'fb.1.1710000000000.abcd';
    document.cookie = '_fbp=' + fbp;
    await vi.advanceTimersByTimeAsync(2000);
    await watcher.refresh();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith({ sessionId: 'cs_test', meta: { fbp } });
    document.cookie += '; _fbc=' + fbc;
    await watcher.refresh();
    expect(update).toHaveBeenLastCalledWith({ sessionId: 'cs_test', meta: { fbp, fbc } });
    watcher.stop();
    document.cookie = '_fbc=' + fbc;
    await vi.advanceTimersByTimeAsync(5000);
    expect(update).toHaveBeenCalledTimes(3);
  });

  it('does nothing for a store without pixels', async () => {
    const { fbq, trackPageView, trackInitiateCheckout, trackPixelOnce } = await page();
    trackPageView([]);
    trackPageView(undefined);
    trackInitiateCheckout([], 'cs_1', { value: 27, currency: 'USD' });
    trackPixelOnce('purchase-cs_1', [], 'Purchase', { value: 27, currency: 'USD' });
    expect(fbq).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('purchase-cs_1')).toBeNull();
  });

  it('sends a purchase once per session, to every pixel, with the same event id', async () => {
    const { fbq, trackPixelOnce } = await page();
    const purchase = () => trackPixelOnce('purchase-cs_1', ['11111', '22222'], 'Purchase', { value: 27, currency: 'USD' });
    purchase();
    purchase();
    expect(fbq.mock.calls.filter(call => call[0] === 'trackSingle')).toEqual([
      ['trackSingle', '11111', 'Purchase', { value: 27, currency: 'USD' }, { eventID: 'purchase-cs_1' }],
      ['trackSingle', '22222', 'Purchase', { value: 27, currency: 'USD' }, { eventID: 'purchase-cs_1' }],
    ]);
  });

  it('does not count the purchase again in a later visit of the same browser', async () => {
    const { fbq, trackPixelOnce } = await page();
    const kept = new Map();
    vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) });
    trackPixelOnce('purchase-cs_2', ['11111'], 'Purchase', { value: 27, currency: 'USD' });
    // A new tab: empty session storage, same browser storage (the landing sent the buyer back).
    const fresh = new Map();
    vi.stubGlobal('sessionStorage', { getItem: key => fresh.get(key) ?? null, setItem: (key, value) => fresh.set(key, value) });
    trackPixelOnce('purchase-cs_2', ['11111'], 'Purchase', { value: 27, currency: 'USD' });
    expect(fbq.mock.calls.filter(call => call[0] === 'trackSingle')).toHaveLength(1);
  });
});
