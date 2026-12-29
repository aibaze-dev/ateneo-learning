// Explicit sandbox probe. Never runs during build, deploy or the offline test suite.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import Stripe from 'stripe';
import { runnerImport } from 'vite';
import { sessionExpiresAt } from '../shared/checkout-session.js';

const key = process.env.STRIPE_SECRET_KEY;
if (!/^sk_test_[a-zA-Z0-9]+$/.test(key ?? '')) {
  throw new Error('Se requiere una clave secreta de prueba de Stripe.');
}
const { module: { API_VERSION, expireLegacyCheckout, readCheckoutCart } } =
  await runnerImport('./convex/lib/stripe.ts');
const stripe = new Stripe(key, { apiVersion: API_VERSION, timeout: 15000, maxNetworkRetries: 0 });
const cleanup = [];
let step = 'inicio';
const seconds = () => Math.floor(Date.now() / 1000);

async function session(product, amount, options = {}) {
  const result = await stripe.checkout.sessions.create({
    mode: 'payment', ui_mode: 'elements', return_url: 'http://localhost:5173/',
    adaptive_pricing: { enabled: false }, expires_at: sessionExpiresAt(),
    line_items: [{ price_data: { product, currency: 'usd', unit_amount: amount }, quantity: 1 }],
    ...options,
  });
  assert.equal(result.livemode, false);
  cleanup.push(async () => {
    const current = await stripe.checkout.sessions.retrieve(result.id);
    if (current.status === 'open') assert.ok(await expireLegacyCheckout(key, result.id));
  });
  assert.equal(result.status, 'open');
  assert.equal(result.amount_total, amount);
  return result;
}

const saveOptions = { customer_creation: 'always', saved_payment_method_options: { payment_method_save: 'enabled' } };
async function probe(product) {
  step = 'opción de guardado en Checkout Elements';
  const main = await session(product.id, 1900, saveOptions);
  assert.equal(main.saved_payment_method_options?.payment_method_save, 'enabled');
  console.log('Stripe acepta configurar el guardado en la compra principal.');

  // Model a customer already linked to a test card. This doesn't test the buyer's consent UI.
  step = 'cliente y tarjeta de prueba';
  const customer = await stripe.customers.create({ description: 'Ateneo · prueba aislada' });
  assert.equal(customer.livemode, false);
  cleanup.push(() => stripe.customers.del(customer.id));
  const setup = await stripe.setupIntents.create({
    customer: customer.id, payment_method: 'pm_card_visa', usage: 'on_session',
    allowed_payment_method_types: ['card'], confirm: true,
  });
  assert.equal(setup.status, 'succeeded');
  const card = await stripe.paymentMethods.retrieve(setup.payment_method);
  assert.ok(card.customer === customer.id && card.type === 'card' && !card.livemode);

  step = 'vencimiento de la sesión del adicional';
  // Simulate opening a second checkout 29 minutes after a successful first payment.
  const deadline = seconds() + 60;
  await assert.rejects(session(product.id, 1000, { customer: customer.id, expires_at: deadline }),
    error => error.statusCode === 400 && /expires_at.*at least 30 minutes/i.test(error.message));
  const offer = await session(product.id, 1000, { customer: customer.id });
  assert.ok(offer.expires_at > deadline);
  console.log('Stripe rechaza el minuto restante. Una sesión válida supera el plazo.');

  step = 'recuperación independiente y precio anterior';
  const recovery = await session(product.id, 700);
  assert.equal(recovery.customer, null);
  assert.ok(recovery.id !== offer.id && recovery.client_secret !== offer.client_secret);
  const cart = { sessionId: offer.id, total: 1000, currency: 'USD' };
  assert.ok(await readCheckoutCart(key, cart));
  assert.equal(await readCheckoutCart(key, { ...cart, total: 700 }), null);
  console.log('El formulario de recuperación puede aislarse. Abrirlo a 7 USD deja abierta la sesión de 10 USD.');

  step = 'cierre explícito de la sesión anterior';
  assert.equal(await expireLegacyCheckout(key, offer.id), true);
  assert.equal(await readCheckoutCart(key, cart), null);
  assert.ok(await readCheckoutCart(key, { ...cart, sessionId: recovery.id, total: 700 }));
  console.log('Cerrar la sesión de 10 USD conserva la de 7 USD. El cierre requiere una llamada adicional.');
}

// This reproduces the Checkout experiment, not a production authorization flow.
// A visit lives only in this process and in the document that initiated the payment.
async function browserProbe(product) {
  step = 'formulario de prueba';
  const publishable = process.env.VITE_STRIPE_PUBLISHABLE_KEY;
  assert.ok(/^pk_test_[a-zA-Z0-9]+$/.test(publishable ?? ''));
  const page = await readFile(new URL('./post-purchase-sandbox.html', import.meta.url));
  const visits = new Map();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.headers.host !== host) return res.writeHead(403).end();
    if (req.method === 'GET' && req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
    if (req.method !== 'POST' || req.headers.origin !== origin) return res.writeHead(403).end();
    const reply = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    try {
      const options = { allowed_payment_method_types: ['card'], return_url: origin + '/' };
      if (req.url === '/start' && visits.size < 8) {
        const main = await session(product.id, 1900, { ...options, ...saveOptions });
        const visit = crypto.randomUUID();
        visits.set(visit, { main });
        cleanup.push(async () => {
          const { customer } = await stripe.checkout.sessions.retrieve(main.id);
          if (customer) await stripe.customers.del(customer);
        });
        return reply({ publishable, visit, clientSecret: main.client_secret });
      }
      const entry = visits.get(req.headers['x-visit']);
      if (!entry) return res.writeHead(403).end();
      if (req.url === '/receipt' || req.url === '/offer') {
        const main = await stripe.checkout.sessions.retrieve(entry.main.id, { expand: ['payment_intent.payment_method'] });
        const method = main.payment_intent?.payment_method;
        assert.ok(!main.livemode && main.customer && main.payment_status === 'paid' && main.amount_total === 1900);
        const cards = await stripe.paymentMethods.list({ customer: main.customer, type: 'card' });
        const saved = method?.customer === main.customer && cards.data.some(card => card.id === method.id);
        if (req.url === '/receipt') return reply({ saved, count: cards.data.length });
        assert.ok(saved && !entry.started);
        entry.started = true;
        entry.method = method.id;
        entry.extra = await session(product.id, 700, { ...options, customer: main.customer });
        return reply({ clientSecret: entry.extra.client_secret, paymentMethod: entry.method });
      }
      if (req.url === '/result' && entry.extra) {
        const extra = await stripe.checkout.sessions.retrieve(entry.extra.id, { expand: ['payment_intent'] });
        assert.ok(!extra.livemode && extra.currency === 'usd' && extra.amount_total === 700);
        return reply({ paid: extra.payment_status === 'paid', same: extra.payment_intent?.payment_method === entry.method });
      }
      res.writeHead(404).end();
    } catch {
      res.writeHead(400).end();
    }
  });
  let host, origin;
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  host = '127.0.0.1:' + server.address().port;
  origin = 'http://' + host;
  console.log('Prueba local de Stripe ·', origin, '· Ctrl+C para cerrar y limpiar. Cierre automático en 10 min.');
  await new Promise(resolve => {
    const timeout = setTimeout(stop, 600_000);
    function stop() {
      clearTimeout(timeout);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      server.close(resolve);
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

try {
  step = 'producto temporal';
  const product = await stripe.products.create({ name: 'Ateneo · prueba de postcompra' });
  assert.equal(product.livemode, false);
  cleanup.push(() => stripe.products.update(product.id, { active: false }));
  if (process.argv.includes('--browser')) await browserProbe(product);
  else await probe(product);
} catch (error) {
  // Stripe errors can contain request details. Never print the raw response, identifiers or keys.
  console.error('Falló la prueba de Stripe en', step, error.type ?? error.name, error.statusCode, error.code, error.param);
  process.exitCode = 1;
} finally {
  for (const remove of cleanup.reverse()) {
    try { await remove(); }
    catch {
      console.error('Quedó pendiente la limpieza de un recurso de prueba en Stripe.');
      process.exitCode = 1;
    }
  }
}
