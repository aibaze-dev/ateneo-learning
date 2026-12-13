import { createHmac } from 'node:crypto';
import { vi } from 'vitest';
import { convexTest } from 'convex-test';
import betterAuth from '@convex-dev/better-auth/test';
import staticHosting from '@convex-dev/static-hosting/test';
import schema from '../convex/schema';
import { api } from './api';
import { BASE_CURRENCY } from '../shared/currencies.js';

const modules = { ...import.meta.glob('../convex/**/*.ts'), '../convex/_generated/api.js': () => import('./api') };
export const origin = 'https://auth-test.convex.site';
export const WEBHOOK_SECRET = 'whsec_test_only';

export function backend() {
  const t = convexTest(schema, modules);
  betterAuth.register(t);
  staticHosting.register(t);
  return t;
}

// Registers a real account through Better Auth and returns a client acting as that user.
export async function signedIn(t, email) {
  const headers = { 'Content-Type': 'application/json', Origin: origin, 'Better-Auth-Cookie': '', 'Sec-Fetch-Site': 'cross-site' };
  const credentials = { email, password: 'Strong-passphrase-123' };
  await t.fetch('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ ...credentials, name: 'Tester' }) });
  const login = await t.fetch('/api/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify(credentials) });
  const token = login.headers.get('set-better-auth-cookie').match(/(?:^|,\s*)([^=;,]*session_token)=([^;]+)/);
  const jwt = await t.fetch('/api/auth/convex/token', { headers: { Origin: origin, 'Better-Auth-Cookie': `${token[1]}=${decodeURIComponent(token[2])}` } });
  const claims = JSON.parse(Buffer.from((await jwt.json()).token.split('.')[1], 'base64url').toString());
  return t.withIdentity({ subject: claims.sub, sessionId: claims.sessionId });
}

// Replaces only the Stripe API; every other request keeps using the real fetch.
// `failFirst` makes that many new keys fail with a 500 that, like Stripe, is replayed for
// every later request with the same key. `forget()` drops saved keys (Stripe does so after ~24 h).
export function mockStripe({ fail = false, failFirst = 0 } = {}) {
  const realFetch = globalThis.fetch;
  const requests = [];
  const sessions = new Map();
  let created = 0;
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.stripe.com/')) return realFetch(url, init);
    const body = Object.fromEntries(new URLSearchParams(init.body));
    const key = init.headers['Idempotency-Key'];
    requests.push({ url: String(url), headers: init.headers, body });
    const error = new Response(JSON.stringify({ error: { type: 'api_error' } }), { status: 500 });
    if (fail) return error;
    if (!sessions.has(key)) {
      if (failFirst > 0) { failFirst -= 1; sessions.set(key, 'failed'); }
      else { created += 1; sessions.set(key, { id: `cs_test_${created}`, client_secret: `secret_${created}` }); }
    }
    if (sessions.get(key) === 'failed') return error;
    return new Response(JSON.stringify(sessions.get(key)), { status: 200 });
  });
  return { requests, forget: () => sessions.clear() };
}

// Replaces only the Resend API on top of whatever fetch is installed (for example mockStripe).
export function mockResend(responses = []) {
  const previousFetch = globalThis.fetch;
  const emails = [];
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.resend.com/')) return previousFetch(url, init);
    emails.push({ headers: init.headers, body: JSON.parse(init.body) });
    const status = responses.length ? responses.shift() : 200;
    return new Response(JSON.stringify(status === 200 ? { id: `email_${emails.length}` } : { name: 'application_error' }), { status });
  });
  return { emails };
}

// Replaces only the Discord webhook on top of whatever fetch is installed.
export function mockDiscord(url, status = 204) {
  const previousFetch = globalThis.fetch;
  const messages = [];
  vi.stubGlobal('fetch', async (target, init) => {
    if (String(target) !== url) return previousFetch(target, init);
    messages.push(JSON.parse(init.body));
    return new Response(null, { status });
  });
  return { messages };
}

let eventCounter = 0;
export function stripeEvent(type, object, id = `evt_${++eventCounter}`) {
  return { id, type, data: { object } };
}

export function sendWebhook(t, event, { secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const payload = JSON.stringify(event);
  const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return t.fetch('/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` }, body: payload });
}

export const content = {
  hero: { title: 'Aprendé a invertir', subtitle: 'Una guía práctica', imageUrl: '', ctaText: 'Quiero mi copia' },
  benefits: { title: 'Qué vas a aprender', items: ['Presupuesto', 'Ahorro'] },
  bonuses: { title: 'Bonos incluidos' },
  faq: { title: 'Preguntas', items: [{ question: '¿Es digital?', answer: 'Sí.' }] },
  guarantee: { title: 'Garantía', text: '7 días.' },
  style: { accentColor: '#c15f3c' },
};

// A product of an offer: an e-book with one PDF in each of `languages`.
// `extra` overrides any field, for example { type: 'app', appUrl, files: undefined }.
export const product = (name, slug, role = 'main', languages = ['en'], extra = {}) => ({
  type: 'e-book', role, name, description: `Descripción de ${name}`, coverUrl: '',
  files: languages.map(language => ({ language, deliverables: [{ title: 'PDF', url: `https://files.example.com/${slug}.pdf` }] })),
  ...extra,
});

// An offer with its products and one store selling it, as most tests need them.
//   main: { key, name, price, reference? }           the main product and its price in the store
//   bonuses: [{ key, name, value? }]                 free with the main product
//   upsells: [{ key, name, price, reference? }]      extras the buyer may add
//   post: { key, name, price, downsellPercent?, enabled? }   the post-purchase offer
// Every product gets a PDF at https://files.example.com/<key>.pdf in the store's language (and in
// `languages`, when the offer will open more stores). Returns { offerId, storeId, ids } with
// ids[key] the product of that key. The store has no landing yet: save and publish one, or
// open its checkout on its own, as the test needs.
// Every store opens in the base currency. `currency` writes another one on it: amounts are
// counted, capped and sent to Stripe by the rules of their currency, and the tests of those
// rules need a store in each.
export async function openStore(admin, { name = 'Oferta de prueba', language = 'en', languages = [language], translated = false, currency, status = 'active', subdomain,
  main = { key: 'main', name: 'Ebook principal', price: 2700 }, bonuses = [], upsells = [], post, pixels = [], downsell } = {}) {
  const offerId = await admin.mutation(api.offers.create, { name, sourceLanguage: language });
  const ids = {};
  const prices = [];
  const add = async (item, role) => {
    const { key, name: productName, price, reference, value, downsellPercent, enabled, ...extra } = item;
    const data = product(productName, key, role, languages, extra);
    // Fixtures testing another concern may provide pre-reviewed product copies for every market.
    if (translated) data.texts = Object.fromEntries(languages.filter(code => code !== language)
      .map(code => [code, { name: data.name, description: data.description, ...data.texts?.[code] }]));
    ids[key] = await admin.mutation(api.products.create, { offerId, ...data });
    const entry = { productId: ids[key], ...(price !== undefined ? { price } : {}), ...(reference ?? value) !== undefined ? { reference: reference ?? value } : {} };
    if (Object.keys(entry).length > 1) prices.push(entry);
  };
  if (main) await add(main, 'main');
  for (const bonus of bonuses) await add(bonus, 'bonus');
  for (const upsell of upsells) await add(upsell, 'upsell');
  if (post) await add(post, 'post_purchase');
  await admin.mutation(api.offers.update, {
    id: offerId,
    tracking: { metaPixelIds: pixels },
    ...(post ? { postPurchase: { enabled: post.enabled ?? true, ...(post.downsellPercent ? { downsellPercent: post.downsellPercent } : {}) } } : {}),
    ...(downsell ? { downsell } : {}),
  });
  const own = Boolean(currency) && currency.toUpperCase() !== BASE_CURRENCY;
  const storeId = await admin.mutation(api.stores.create, { offerId, language, status, prices: own ? [] : prices, ...(subdomain ? { subdomain } : {}) });
  if (own) {
    await admin.run(ctx => ctx.db.patch(storeId, { currency: currency.trim().toUpperCase() }));
    await admin.mutation(api.stores.setPrices, { id: storeId, prices });
  }
  return { offerId, storeId, ids, prices };
}

// Saves and publishes the classic landing of a store at its address.
export async function publishLanding(admin, storeId, subdomain, draft = content) {
  await admin.mutation(api.landings.saveDraft, { storeId, subdomain, template: 'classic', draft });
  await admin.mutation(api.landings.publish, { storeId });
}

// A streamed Messages API response (server-sent events), as the Anthropic SDK reads it.
export function claudeReply(text, { stopReason = 'end_turn' } = {}) {
  const events = [
    ['message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
    ...(text === null ? [] : [
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ]),
    ['message_delta', { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null, ...(stopReason === 'refusal' ? { stop_details: { type: 'refusal', category: null, explanation: null } } : {}) }, usage: { output_tokens: 1 } }],
    ['message_stop', { type: 'message_stop' }],
  ];
  const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
