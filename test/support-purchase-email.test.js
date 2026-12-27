import { expect, it } from 'vitest';
import { api } from './api';
import { campaign, campaignEnv, paidSession, start } from './campaign-fixture';
import { mockStripe, openCheckout, openStore, rows, sendWebhook } from './helpers';

campaignEnv();

// /soporte asks with the Stripe session the browser keeps of its last purchase.
const email = (t, subdomain, sessionId) => t.query(api.contact_requests.purchaseEmail, { subdomain, sessionId });

it('starts the support form with the email of the purchase, only once it is paid and in its own store', async () => {
  const { t, admin } = await campaign();
  mockStripe();
  const { storeId: otherStore } = await openStore(admin, { name: 'Otra tienda', main: { key: 'main', name: 'Libro', price: 1000 } });
  await openCheckout(admin, otherStore, 'otra-tienda');

  const { sessionId } = await start(t);
  await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'buyer@example.com', name: 'Ana' });
  // An email typed in a checkout that was not paid is not a purchase.
  expect(await email(t, 'inversion', sessionId)).toBeNull();

  expect((await sendWebhook(t, paidSession(sessionId, 2700))).status).toBe(200);
  expect(await rows(t, 'orders')).toMatchObject([{ status: 'paid' }]);
  expect(await email(t, 'inversion', sessionId)).toBe('buyer@example.com');
  expect(await email(t, 'otra-tienda', sessionId)).toBeNull();
  expect(await email(t, 'no-existe', sessionId)).toBeNull();
  expect(await email(t, 'inversion', 'cs_test_unknown')).toBeNull();
  expect(await email(t, 'inversion', 'not-a-session')).toBeNull();
});
