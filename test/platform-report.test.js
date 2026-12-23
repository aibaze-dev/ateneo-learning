import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { api } from './api';
import { campaign, campaignEnv, paidSession } from './campaign-fixture';
import { mockStripe, rows, sendWebhook, startCheckout } from './helpers';
import { createReport } from '../shared/analytics.js';
import { MemoryRouter } from 'react-router-dom';
import DeviceBreakdown from '../src/panel/analytics/DeviceBreakdown.jsx';
import { AnalyticsResults } from '../src/panel/analytics/StoreAnalyticsPage.jsx';
import RecentActivity from '../src/panel/sales/RecentActivity.jsx';
import { formatPlatform } from '../src/lib/format.js';

campaignEnv();
const facebook = { deviceType: 'mobile', operatingSystem: 'android', browser: 'facebook' };
const safari = { deviceType: 'mobile', operatingSystem: 'ios', browser: 'safari' };

it('keeps the original device on retries and after payment, and tracks a separate post-purchase', async () => {
  const { t, admin, ids, offerId } = await campaign();
  mockStripe();
  const attemptId = crypto.randomUUID();
  const args = { upsellProductIds: [ids.upsellA], attemptId };
  const { sessionId } = await startCheckout(t, { ...args, ...facebook });
  await startCheckout(t, { ...args, ...safari });
  await sendWebhook(t, paidSession(sessionId, 3600));
  const child = await t.action(api.checkout.startPostPurchase, { parentSessionId: sessionId, attemptId: crypto.randomUUID(), via: 'path', ...safari });
  await sendWebhook(t, paidSession(child.sessionId, 4700));
  expect(await rows(t, 'orders')).toMatchObject([{ ...facebook, status: 'paid' }, { ...safari, status: 'paid' }]);
  const lists = [await admin.query(api.orders.list, {}), await admin.query(api.orders.recentSales, {}),
    (await admin.action(api.analytics.offerBalance, { offerId })).recent];
  for (const list of lists) {
    expect(list.map(formatPlatform).sort()).toEqual(['Android · Facebook', 'iPhone · Safari']);
  }
});

it('counts main purchases across pages while keeping payments and first-visit people distinct', () => {
  const day = '2026-12-10', report = createReport(day, day);
  report.add([{ day, ...facebook, page: 'landing', ipHash: 'same' }]);
  report.add([{ day, ...safari, page: 'checkout', ipHash: 'same' }, { day, ...safari, page: 'landing' }]);
  const payment = { day, currency: 'USD', usd: 100 };
  report.addPurchases(Array.from({ length: 20 }, (_, i) => ({ ...payment, ...(i < 8 ? safari : i < 18 ? facebook : {}) })));
  report.addPurchases(Array.from({ length: 3 }, () => ({ ...payment, ...safari, postPurchase: true })));
  const data = report.finish();
  expect(data.total).toMatchObject({ uniques: 1, purchases: 23, checkoutPurchases: 20 });
  expect(data.systems.ios).toMatchObject({ people: 0, checkoutPurchases: 8, purchases: 11 });
  expect(data.browsers.facebook).toMatchObject({ people: 1, checkoutPurchases: 10 });
  expect(data.systems.unknown.checkoutPurchases).toBe(2);
  const html = renderToStaticMarkup(createElement(DeviceBreakdown, { data }));
  for (const text of ['iPhone', 'Android', 'Sin identificar', '40%', '50%', '10%']) expect(html.replace(/\s/g, '')).toContain(text.replace(/\s/g, ''));
});

it('shows the latest orders of the market next to the chart, and the platforms at the end', () => {
  const day = '2026-12-10';
  const orders = [{ _id: 'o1', status: 'paid', total: 3600, currency: 'USD', createdAt: Date.UTC(2026, 11, 10), buyer: { name: 'Ana Compradora' } }];
  const page = report => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AnalyticsResults, {
    data: { ...report.finish(), asOf: Date.UTC(2026, 11, 10) },
    activity: createElement(RecentActivity, { storeId: 's1', orders }),
  })));
  const busy = createReport(day, day);
  busy.add([{ day, ...facebook, page: 'landing', ipHash: 'one' }]);
  busy.addPurchases([{ day, currency: 'USD', usd: 36, ...facebook }]);
  const html = page(busy);
  expect(html).toContain('Ana Compradora');
  expect(html).toContain('/panel/tiendas/s1/cobros');
  const order = ['Actividad reciente', 'Ver personas y compras por día', '>Personas y compras<'].map(text => html.indexOf(text));
  expect(order.every(index => index >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // The orders do not depend on the period: a quiet one still shows them.
  const quiet = page(createReport(day, day));
  expect(quiet).toContain('Ana Compradora');
  expect(quiet).not.toContain('>Personas y compras<');
});
