// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import MetaAdsSection, { MarketAdSummary, useMetaAds } from '../src/panel/analytics/MetaAdsSection.jsx';

const save = vi.fn();
vi.mock('convex/react', () => ({
  useMutation: () => save,
  useQuery: () => [{ campaign: '', spend: { amount: 20000, currency: 'MXN' }, updatedAt: 1 }],
}));

function Market() {
  const history = { data: { fx: { rates: { MXN: 20 } }, total: { revenue: { USD: 2500 }, checkoutPurchases: 1 } } };
  const ads = useMetaAds({ _id: 'store' }, history, true);
  return createElement(Fragment, null,
    createElement(MarketAdSummary, { ads, history }),
    createElement(MetaAdsSection, { ads, history }));
}

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('keeps the original expense when a replacement is opened or emptied before saving impressions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(Market)));
  const button = text => [...document.querySelectorAll('button')].find(el => el.textContent === text);
  const input = (mode, value) => act(async () => {
    const el = document.querySelector('input[inputmode="' + mode + '"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Reemplazar gasto en USD').click());
  expect(button('Guardar').disabled).toBe(true);
  await input('decimal', '20');
  expect(document.body.textContent).toContain('1,25×');
  await input('decimal', '');
  expect(document.body.textContent).toContain('2,5×');
  await input('numeric', '75');
  await act(async () => button('Guardar').click());
  expect(save).toHaveBeenCalledWith({ storeId: 'store', expectedUpdatedAt: 1, campaign: '', impressions: 75, clicks: null });
});
