import { createHmac } from 'node:crypto';
import { vi } from 'vitest';
import { convexTest } from 'convex-test';
import betterAuth from '@convex-dev/better-auth/test';
import staticHosting from '@convex-dev/static-hosting/test';
import schema from '../convex/schema';
import { api } from './api';

const modules = { ...import.meta.glob('../convex/**/*.ts'), '../convex/_generated/api.js': () => import('./api') };
export const origin = 'https://auth-test.convex.site';
export const WEBHOOK_SECRET = 'whsec_test_only';

export function backend() {
  const t = convexTest(schema, modules);
  betterAuth.register(t);
  staticHosting.register(t);
  return t;
}

// A due step reserves the message and enqueues delivery in a separate job.
export async function advance(t, minutes) {
  vi.advanceTimersByTime(minutes * 60_000);
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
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
  const responses = new Map();
  let created = 0;
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.stripe.com/')) return realFetch(url, init);
    const body = Object.fromEntries(new URLSearchParams(init.body));
    const key = init.headers['Idempotency-Key'];
    const method = init.method ?? 'GET';
    requests.push({ url: String(url), method, headers: init.headers, body });
    const error = () => Response.json({ error: { type: 'api_error' } }, { status: 500 });
    if (fail) return error();
    const id = String(url).match(/\/checkout\/sessions\/(cs_test_\d+)$/)?.[1];
    if (id && !sessions.has(id)) return Response.json({}, { status: 404 });
    if (id && method === 'GET') return Response.json(sessions.get(id));
    const params = JSON.stringify([url, body]);
    const previous = responses.get(key);
    if (previous) {
      if (params !== previous.params) return Response.json({ error: { type: 'idempotency_error' } }, { status: 400 });
      return previous.session ? Response.json(previous.session) : error();
    }
    if (failFirst > 0) {
      failFirst -= 1;
      responses.set(key, { params });
      return error();
    }
    const session = id ? { ...sessions.get(id) } : {
      id: `cs_test_${++created}`, client_secret: `secret_${created}`, status: 'open',
      expires_at: Number(body.expires_at), client_reference_id: body.client_reference_id,
      ...(body['name_collection[individual][enabled]'] === 'true' && { name_collection: { individual: { enabled: true, optional: false } } }),
    };
    session.amount_total = Object.entries(body).filter(([field]) => field.endsWith('[unit_amount]'))
      .reduce((sum, [field, price]) => sum + Number(price) * Number(body[field.replace('[price_data][unit_amount]', '[quantity]')]), 0);
    session.currency = body['line_items[0][price_data][currency]'];
    session.metadata = { cartRevision: body['metadata[cartRevision]'] };
    sessions.set(session.id, session);
    responses.set(key, { params, session });
    return Response.json(session);
  });
  return { requests, forget: () => responses.clear() };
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

export function mockEmailit(reply) {
  const previousFetch = globalThis.fetch;
  const requests = [];
  vi.stubEnv('EMAILIT_API_KEY', 'emailit_test_only');
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.emailit.com/')) return previousFetch(url, init);
    const body = JSON.parse(init.body);
    requests.push({ url, method: init.method, headers: init.headers, body });
    return reply(body.email, init.signal);
  });
  return requests;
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

// Replaces only Meta's Marketing API for ad accounts and insights, on top of whatever fetch is
// installed. `accounts` is what a token sees ({ account_id, name, currency, timezone_name }) and
// `rows` what was spent: { account, campaign, name, day, hour, spend (cents), impressions, clicks }.
// A row with `unlisted` counts in the account total and in no campaign. Both lists, `failList`
// and `failAccounts` can change between requests; `requests` records every one.
export function mockMetaAds({ accounts = [], rows = [], pageSize = 500 } = {}) {
  const previousFetch = globalThis.fetch;
  // `usage`: the share of its quota, in percent, Meta reports with every answer.
  const state = { accounts, rows, pageSize, requests: [], failList: false, failAccounts: new Set(), usage: 0 };
  vi.stubGlobal('fetch', async (url, init) => {
    const target = new URL(String(url));
    const path = target.pathname.replace(/^\/v[\d.]+\//, '');
    const insights = /^act_(\d+)\/insights$/.exec(path);
    if (target.hostname !== 'graph.facebook.com') return previousFetch(url, init);
    // No request of a test ever reaches Meta: one this mock does not know fails here.
    if (path !== 'me/adaccounts' && !insights) throw new Error(`Meta request not mocked: ${path}`);
    const params = Object.fromEntries(target.searchParams);
    state.requests.push({ path, params, at: Date.now() });
    const headers = state.usage ? { 'x-business-use-case-usage': JSON.stringify({ 123: [{ type: 'ads_insights', call_count: state.usage, total_cputime: 1, total_time: 2, estimated_time_to_regain_access: 0 }] }) } : {};
    const error = (message, code) => Response.json({ error: { message, code } }, { status: 400, headers });
    let data = state.accounts;
    if (!insights && state.failList) return error(`Invalid OAuth access token ${params.access_token}`, 190);
    if (insights) {
      if (state.failAccounts.has(insights[1])) return error('User request limit reached', 17);
      const range = params.time_range ? JSON.parse(params.time_range) : { since: '0000', until: '9999' };
      const byCampaign = params.level === 'campaign';
      const groups = new Map();
      for (const row of state.rows) {
        if (row.account !== insights[1] || row.day < range.since || row.day > range.until || (byCampaign && row.unlisted)) continue;
        const hour = params.breakdowns ? String(row.hour ?? 0).padStart(2, '0') : '';
        const key = [byCampaign ? row.campaign : '', row.day, hour].join('|');
        const group = groups.get(key) ?? {
          ...(byCampaign ? { campaign_id: row.campaign, campaign_name: row.name } : {}), date_start: row.day, date_stop: row.day,
          ...(hour ? { [params.breakdowns]: `${hour}:00:00 - ${hour}:59:59` } : {}), spend: 0, impressions: 0, clicks: 0,
        };
        for (const field of ['spend', 'impressions', 'clicks']) group[field] += row[field] ?? 0;
        groups.set(key, group);
      }
      data = [...groups.values()].map(({ spend, impressions, clicks, ...group }) => ({ ...group, spend: (spend / 100).toFixed(2), impressions: String(impressions), inline_link_clicks: String(clicks) }));
    }
    const offset = Number(params.after ?? 0);
    const more = offset + state.pageSize < data.length;
    return Response.json({
      data: data.slice(offset, offset + state.pageSize),
      paging: { cursors: { after: String(offset + state.pageSize) }, ...(more ? { next: `https://graph.facebook.com/next?access_token=${params.access_token}` } : {}) },
    }, { headers });
  });
  return state;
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

// A checkout as its editor saves it (shared/checkout-content.js): the parts a test does not name
// keep their defaults.
export const content = { guarantee: { enabled: true, text: '7 días.' } };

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
// ids[key] the product of that key. The store shows nothing yet: publish its quiz or its custom
// landing, or open its checkout on its own (openCheckout), as the test needs.
// Every store prices in the base currency. A test about the rules of another currency goes
// through a buyer who pays in it (test/local-prices.test.js).
export async function openStore(admin, { name = 'Oferta de prueba', language = 'en', languages = [language], translated = false, status = 'active', subdomain,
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
  const storeId = await admin.mutation(api.stores.create, { offerId, language, status, prices, ...(subdomain ? { subdomain } : {}) });
  return { offerId, storeId, ids, prices };
}

// Makes a store sell at `subdomain` without a quiz or a custom landing: its checkout on its own.
export async function openCheckout(admin, storeId, subdomain) {
  if (subdomain) await admin.mutation(api.stores.setSubdomain, { id: storeId, subdomain });
  await admin.mutation(api.stores.setDirectCheckout, { id: storeId, enabled: true });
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

// The account most tests sign in with to use the panel; each test names it in ADMIN_EMAILS.
export const ADMIN = 'owner@example.com';

// A file as an upload leaves it in storage. convex-test omits the contentType when storing a Blob,
// so this supplies the metadata Convex records from the upload's Content-Type header. Each file
// has its own content: the address convex-test gives a file comes from it.
let storedCounter = 0;
export async function storedFile(t, contentType, size = 16) {
  return t.run(async ctx => {
    const id = await ctx.storage.store(new Blob([`test upload ${++storedCounter}`], { type: contentType }));
    await ctx.db.patch(id, { contentType, size });
    return id;
  });
}
// Whether storage still has the file.
export const fileExists = (t, storageId) => t.run(async ctx => Boolean(await ctx.db.system.get(storageId)));

// Every row of a table.
export const rows = (t, table) => t.run(ctx => ctx.db.query(table).collect());

// A visitor opening the checkout of a store: `subdomain`, the extras they add and anything else
// checkout.start takes. Each call is a new attempt unless it names one.
export const startCheckout = (t, { subdomain = 'inversion', upsellProductIds = [], attemptId = crypto.randomUUID(), ...extra } = {}) =>
  t.action(api.checkout.start, { subdomain, upsellProductIds, attemptId, via: 'path', ...extra });

// Stripe reporting a paid checkout session. `extra` replaces any of its fields.
export const paidSession = (sessionId, amount, extra = {}) => stripeEvent('checkout.session.completed', {
  id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: amount, currency: 'usd',
  customer_details: { email: 'buyer@example.com', name: 'Ana' }, ...extra,
});

// A fake translator: "PT " in front of every text, markers kept, like the model is told to.
// Returns the requests it received. A text `omit` picks, or `translate` returns undefined for, is
// left out of the answer. `broken` answers no JSON: always, or for the requests it picks by number.
export function mockTranslator({ translate = text => `PT ${text}`, omit = () => false, broken = false } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    const fails = typeof broken === 'function' ? broken(calls.length) : broken;
    calls.push(body);
    const items = JSON.parse(body.messages[0].content).flatMap(({ index, text }) => {
      const answer = omit(text) ? undefined : translate(text);
      return answer === undefined ? [] : [{ index, text: answer }];
    });
    return claudeReply(fails ? 'not json' : JSON.stringify({ items }));
  });
  return calls;
}
