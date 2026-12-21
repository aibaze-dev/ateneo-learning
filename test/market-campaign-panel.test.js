// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import CampaignAnalytics from '../src/panel/analytics/CampaignAnalytics.jsx';
import { formatRate } from '../src/lib/format.js';

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('filters the period funnel and ad breakdown together and resets an expired campaign', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const total = { landingUniques: 100, checkoutUniques: 25, purchases: 5, checkoutPurchases: 4, revenue: { USD: 12500 } };
  const sources = [
    { attribution: { campaign: 'Verano', content: 'Video A' }, landingPeople: 20, checkoutPeople: 5, purchases: 2, revenue: { USD: 5000 } },
    { attribution: { campaign: 'Invierno', content: 'Video B' }, landingPeople: 80, checkoutPeople: 20, purchases: 2, revenue: { USD: 7500 } },
  ];
  const render = rows => act(async () => root.render(createElement(CampaignAnalytics, { total, sources: rows })));
  await render(sources);
  const stages = () => document.querySelector('[aria-label="Etapas del embudo"]');
  const counts = () => [...stages().querySelectorAll('strong')].map(node => node.textContent);
  expect(counts()).toEqual(['100', '25', '4']);
  expect(document.body.textContent).toContain(formatRate(0.04) + ' de landing a compra');
  const select = document.querySelector('select');
  await act(async () => {
    select.value = [...select.options].find(option => option.textContent === 'Verano').value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(counts()).toEqual(['20', '5', '2']);
  expect(document.body.textContent).toContain(formatRate(0.1) + ' de landing a compra');
  expect(document.querySelector('tbody').textContent).toContain('Video A');
  expect(document.querySelector('tbody').textContent).not.toContain('Video B');
  const groupBy = name => act(async () => [...document.querySelectorAll('[aria-label="Agrupar por"] button')].find(button => button.textContent === name).click());
  await groupBy('Campaña');
  expect(document.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(document.querySelector('tbody').textContent).toContain('Verano');
  await groupBy('Anuncio');
  await act(async () => stages().querySelector('button').click());
  expect(document.body.textContent).toContain('Personas únicas que vieron la landing o el quiz.');
  await render([sources[1]]);
  expect(select.value).toBe('');
  expect(counts()).toEqual(['100', '25', '4']);
  expect(document.querySelector('tbody').textContent).toContain('Video B');
});
