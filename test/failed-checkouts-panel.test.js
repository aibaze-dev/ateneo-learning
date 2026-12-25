// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { InternalThemeProvider } from '../src/components/InternalTheme.jsx';
import { PanelContext } from '../src/panel/PanelContext.jsx';
import { emailState } from '../src/panel/sales/recovery-status.js';
import { formatDate, formatMoney, formatPaymentTime, formatRate } from '../src/lib/format.js';
import { recoveryErrorsPath } from '../src/lib/panel-routes.js';
import { api } from '../src/lib/api.js';
import { startOfDate } from '../shared/analytics.js';
import { POST_STEPS } from '../shared/email-calendar.js';
import { popupJourney } from '../shared/popup-journey.js';
import business from '../src/config/businessData.json';
import { recoveryFixture } from './recovery-panel-fixture.js';
import RecoveryPage from '../src/panel/sales/RecoveryPage.jsx';
import OrdersPage from '../src/panel/sales/OrdersPage.jsx';

const now = Date.UTC(2026, 11, 7, 12);
const HOUR = 3_600_000;
// A person whose checkout expired `hours` ago; `first`, `second` and `third` as the server returns them.
const person = (hours, first, second, { third, ...extra } = {}) => {
  const startedAt = now - hours * HOUR;
  const email = (dueAt, saved) => ({ dueAt, status: null, error: '', updatedAt: saved ? dueAt : null, personalized: false, ...saved });
  return { _id: `o${Math.random()}`, email: 'ana@example.com', name: 'Ana', startedAt, status: 'expired', bought: false, currency: 'USD', total: 1000, items: [{ name: 'Libro', role: 'main' }], attribution: null, emails: [email(startedAt + 40 * 60_000, first), email(startedAt + 24 * HOUR, second), email(startedAt + 7 * 24 * HOUR, third)], ...extra };
};
const sent = { status: 'sent' };
describe('state of each automatic email', () => {
  const state = (row, index = 0) => emailState(row.emails[index], row, now);
  it('tells waiting, sent, not needed, left out and failed apart', () => {
    expect(state(person(0.5))).toEqual({ id: 'scheduled' });
    expect(state(person(2, sent))).toEqual({ id: 'sent' });
    expect(state(person(2, sent, null, { bought: true }), 1)).toEqual({ id: 'bought' });
    expect(state(person(2, { status: 'skipped', error: 'status_changed' }))).toEqual({ id: 'bought' });
    expect(state(person(2, { status: 'skipped', error: 'store_inactive' })).id).toBe('omitted');
    expect(state(person(2, { status: 'failed', error: 'validation_error' }))).toEqual({ id: 'error', detail: 'Resend rechazó los datos del email' });
    expect(state(person(2, { status: 'failed', error: 'algo_nuevo' })).detail).toContain('algo_nuevo');
    expect(state(person(2, { status: 'skipped', error: 'not_configured' })).id).toBe('error');
  });

  it('catches an email that never ran or got stuck, not just the ones that failed', () => {
    expect(state(person(0.75))).toEqual({ id: 'scheduled' });
    expect(state(person(1))).toEqual({ id: 'error', detail: 'pasó la hora y no salió' });
    expect(state(person(1, { status: 'pending' })).id).toBe('sending');
    expect(state(person(3, { status: 'pending' }))).toEqual({ id: 'error', detail: 'quedó a medio enviar' });
  });

  it('follows the third email, and leaves it out for a checkout that failed before it existed', () => {
    expect(state(person(24 * 6, sent, sent), 2)).toEqual({ id: 'scheduled' });
    expect(state(person(24 * 8, sent, sent, { third: sent }), 2)).toEqual({ id: 'sent' });
    expect(state(person(24 * 8, sent, sent), 2)).toEqual({ id: 'error', detail: 'pasó la hora y no salió' });
    expect(state(person(24 * 8, sent, sent, { third: { status: 'skipped', error: 'not_planned' } }), 2)).toEqual({ id: 'omitted', detail: 'este paso no existía en la secuencia original' });
  });

});

const client = { query: vi.fn() };
const detail = vi.fn();
let root, authenticated, facts;
vi.mock('convex/react', () => ({
  useConvex: () => client,
  useConvexAuth: () => ({ isAuthenticated: authenticated }),
  useQuery: (...args) => detail(...args),
}));
const contents = () => document.body.textContent;
const button = label => [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent).includes(label));
const click = label => act(async () => button(label).click());
const response = (page, extra) => ({ page, configured: true, isDone: true, ...extra });
const render = (id = 'market', path = '/fallidos', Page = RecoveryPage) => act(async () => {
  root.render(createElement(InternalThemeProvider, null,
    createElement(MemoryRouter, { initialEntries: [path] },
      createElement(PanelContext.Provider, { value: { store: { _id: id } } }, createElement(Page)))));
});

describe('Recuperación de ventas', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('div')));
    authenticated = true;
    facts = { cart: recoveryFixture('cart', now), post: recoveryFixture('post', now) };
    client.query.mockReset().mockImplementation(async (_, { flow, series }) => response(facts[flow][series]));
    detail.mockReset().mockImplementation((_, { flow }) => facts[flow].detail);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const offers = [
    { _id: 'one', name: 'Cocina', stores: [{ _id: 'es', language: 'es' }, { _id: 'fr', language: 'fr' }] },
    { _id: 'two', name: 'Yoga', stores: [{ _id: 'en', language: 'en' }] },
    { _id: 'empty', name: 'Sin mercados', stores: [] },
  ];
  const stores = offers.flatMap(offer => offer.stores.map(store => ({
    ...store, offerId: offer._id, label: offer.name + ' · ' + store.language.toUpperCase(),
  })));
  const Global = () => createElement(RecoveryPage, { offers, stores });
  const selectOffer = id => act(async () => {
    const select = document.querySelector('select:not(#recovery-period)');
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

  it('counts a shared recipient once across markets, preserves each payment and loads each detail from its own market', async () => {
    client.query.mockImplementation(async (_, { flow, series, storeId }) =>
      response(facts[flow][series].map(row => ({
        ...row, orderId: storeId + '-order', id: storeId + '-payment', emailId: storeId + row.emailId,
      }))));
    await render(null, '/global/recuperacion', Global);
    expect(contents()).toContain('Todas (1)');
    expect(contents()).toContain('1 de 1 destinatario');
    expect(contents()).toContain(formatMoney(4500, 'USD'));
    expect(new Set(client.query.mock.calls.map(([, args]) => args.through)).size).toBe(1);
    expect(detail).not.toHaveBeenCalled();
    await click('ana@example.com');
    for (const storeId of ['es', 'fr', 'en']) {
      expect(detail).toHaveBeenCalledWith(api.recovery.detail, { flow: 'cart', storeId, orderId: storeId + '-order' });
    }
    const dialog = document.querySelector('[role=dialog]').textContent;
    expect(dialog).toContain('Cocina · ES');
    expect(dialog).toContain('Yoga · EN');
    await click('Cerrar');
    client.query.mockClear();
    await selectOffer('one');
    expect(contents()).toContain(formatMoney(3000, 'USD'));
    expect(contents()).not.toContain('Yoga · EN');
    await click('Post-compra');
    expect(contents()).toContain(formatMoney(1500, 'USD'));
    expect(new Set(client.query.mock.calls.map(([, args]) => args.storeId))).toEqual(new Set(['es', 'fr']));
    client.query.mockClear();
    await selectOffer('empty');
    expect(contents()).toContain('Sin mercados para consultar');
    expect(client.query).not.toHaveBeenCalled();
  });

  it('shows the selected step, time and market even when another offer sends sooner', async () => {
    client.query.mockImplementation(async (_, { series, storeId }) => {
      if (series !== 'sequence' || storeId === 'fr') return response([]);
      const early = storeId === 'es';
      return response([{ ...facts.cart.sequence[0], orderId: storeId, states: [
        { step: early ? 4 : 5, state: 'scheduled', dueAt: now + (early ? 6 : 72) * HOUR },
      ] }]);
    });
    await render(null, '/global/recuperacion', Global);
    const personButton = () => document.querySelector('[aria-label="Filtrar personas"]').closest('section').querySelector('li button');
    const person = () => personButton().textContent;
    expect(person()).toContain('ana@example.com');
    expect(person()).toContain('2 pendientes');
    expect(person()).toContain('Cocina · ES');
    await click('Ver pendientes de 72 h (1)');
    expect(person()).toContain('1 pendiente');
    expect(person()).toContain(formatDate(now + 72 * HOUR));
    expect(person()).toContain('Yoga · EN');
    expect(person()).not.toContain('Cocina · ES');
    await act(async () => personButton().click());
    expect(detail.mock.calls[0][1].storeId).toBe('en');
    await click('Cerrar');
    await click('Quitar filtro de paso');
    expect(person()).toContain(formatDate(now + 6 * HOUR));
  });

  it('lists individual sends by effective time across markets and opens the chosen sequence first', async () => {
    const start = Date.now();
    const sequence = (orderId, minutes, step, state = 'scheduled') => ({
      ...facts.cart.sequence[0], orderId, states: [{ state, step, dueAt: start + minutes * 60_000 }],
    });
    const byMarket = {
      es: [sequence('later', 120, 4), sequence('sending', -5, 1, 'sending')],
      fr: [{ ...sequence('first', 10, 5), key: 'otro@example.com', at: start - 10 * HOUR }],
      en: [sequence('earlier', 35, 2), sequence('sent', -10, 4, 'sent')],
    };
    client.query.mockImplementation(async (_, { series, storeId }) => response(series === 'sequence' ? byMarket[storeId] : []));
    await render(null, '/global/recuperacion', Global);
    const queue = () => document.querySelector('[aria-labelledby="upcoming-title"]');
    const entries = [...queue().querySelectorAll('li button')];
    expect(entries).toHaveLength(4);
    expect(entries[0].textContent).toContain('Enviando ahora');
    expect(entries[1].textContent).toContain('Siguiente');
    expect(entries[1].textContent).toContain('En 10 min');
    expect(entries[1].textContent).toContain('otro@example.com');
    expect(entries[1].textContent).toContain('Email 4 · 72 h');
    expect(entries[2].textContent).toContain('Yoga · EN');
    expect(entries[3].textContent).toContain('Cocina · ES');
    expect(detail).not.toHaveBeenCalled();
    await act(async () => entries[2].click());
    expect(detail.mock.calls[0][1]).toMatchObject({ storeId: 'en', orderId: 'earlier' });
    await click('Cerrar');
    await selectOffer('one');
    expect(queue().textContent).not.toContain('Yoga · EN');
  });

  it('paginates upcoming emails separately, respects pauses and excludes inactive help', async () => {
    const start = Date.now();
    client.query.mockImplementation(async (_, { series, flow, storeId }) => {
      if (series !== 'sequence' || storeId !== 'en') return response([], { paused: true });
      return response(Array.from({ length: 6 }, (_, i) => ({
        ...facts[flow].sequence[0], key: i + '@example.com', orderId: String(i),
        states: [{ step: 5, state: flow === 'post' ? 'omitted' : 'scheduled', dueAt: start + (i + 1) * HOUR }],
      })), { paused: true });
    });
    await render(null, '/global/recuperacion', Global);
    const queue = () => document.querySelector('[aria-labelledby="upcoming-title"]');
    expect(queue().querySelectorAll('li')).toHaveLength(5);
    expect(queue().textContent).toContain('En pausa');
    expect(queue().textContent).not.toContain('Siguiente');
    await click('Página siguiente');
    expect(queue().querySelectorAll('li')).toHaveLength(1);
    expect(queue().textContent).toContain('5@example.com');
    await click('Post-compra');
    expect(queue().textContent).toContain('No hay envíos pendientes');
  });

  it('never presents partial totals when one of the selected markets fails', async () => {
    client.query.mockImplementation(async (_, { flow, series, storeId }) => {
      if (storeId === 'en') throw new Error('private');
      return response(facts[flow][series]);
    });
    await render(null, '/global/recuperacion', Global);
    expect(contents()).toContain('No se pudo cargar el informe completo');
    expect(contents()).not.toContain('ana@example.com');
    await selectOffer('one');
    expect(contents()).toContain('ana@example.com');
  });

  it('filters actual pending sends by person and step, excluding untriggered payment help', async () => {
    const upcoming = { key: 'luz@example.com', name: 'Luz', orderId: 'later', type: 'sequence', at: now };
    facts.cart.sequence.push({ ...upcoming, states: [
      { step: 4, state: 'sending', dueAt: now }, { step: 2, state: 'scheduled', dueAt: now + HOUR },
    ] });
    facts.post.sequence.push({ ...upcoming, states: [
      { step: 4, state: 'scheduled', dueAt: now + HOUR }, { step: 5, state: 'omitted', reason: 'not_triggered' },
    ] });
    await render();
    expect(button('Ver pendientes (2)')).toBeTruthy();
    await click('Ver pendientes de 6 h (1)');
    expect(contents()).toContain('Pendientes de 6 h');
    expect(contents()).toContain('Enviando ahora');
    expect(button('Luz')).toBeTruthy();
    expect(button('Ana López')).toBeUndefined();
    await click('Todas (2)');
    expect(button('Ana López')).toBeTruthy();
    await click('Post-compra');
    expect(contents()).toContain('Sin activar');
    expect(button('Ver pendientes de Ayuda de pago (0)').disabled).toBe(true);
    await click('Ver pendientes (1)');
    expect(contents()).toContain('Próximo');
    expect(button('Ana López')).toBeUndefined();
  });

  it('waits for authorization and reports an incomplete load without disclosing provider errors', async () => {
    authenticated = false;
    await render();
    expect(client.query).not.toHaveBeenCalled();
    authenticated = true;
    client.query.mockRejectedValueOnce(new Error('private'));
    await render();
    expect(contents()).toContain('No se pudo cargar el informe completo');
    expect(contents()).not.toContain('private');
    client.query.mockResolvedValue(response([], { configured: false, paused: true }));
    await click('Volver a intentar');
    expect(contents()).toContain('Sin actividad');
    expect(contents()).toContain('Falta configurar');
    expect(contents()).toContain('en pausa');
  });

  it('keeps the cutoff across cursors, ignores late results after switching markets and paginates only people', async () => {
    let finish;
    client.query.mockImplementation(async (_, { series, cursor, storeId }) => {
      if (storeId === 'old') return new Promise(resolve => { finish = resolve; });
      if (series === 'sequence' && !cursor) return response(Array.from({ length: 20 }, (_, i) =>
        ({ type: 'sequence', key: i + '@example.com', at: now })), { isDone: false, continueCursor: 'next' });
      return response(facts.cart[series]);
    });
    await render('old');
    expect(contents()).toContain('Cargando recuperación');
    await render('new');
    await act(async () => finish(response([])));
    const calls = client.query.mock.calls.map(([, args]) => args);
    expect(calls.filter(args => args.storeId === 'old')).toHaveLength(1);
    expect(calls.filter(args => args.cursor === 'next')).toHaveLength(1);
    expect(new Set(calls.slice(1).map(args => args.through)).size).toBe(1);
    expect(contents()).toContain('Todas (21)');
    expect(contents()).not.toContain('ana@example.com');
    expect(contents()).toContain(formatMoney(1500, 'USD'));
    await click('Página siguiente');
    expect(contents()).toContain('ana@example.com');
    await click('Con error');
    expect(contents()).toContain('Sin errores');
  });

  it('connects net figures to the original payment with a refund and separates post from cart', async () => {
    await render();
    expect(contents()).not.toMatch(/Enviar email|Reenviar/);
    expect(contents()).toContain(formatRate(1));
    expect(contents()).toContain('1 clic · 1 cobro');
    expect(contents()).not.toContain('1 cobros');
    await click('Ver cobros · Atribuidos · Carritos');
    const dialog = () => document.querySelector('[role=dialog]').textContent;
    expect(dialog()).toContain(formatMoney(40000, 'MXN'));
    expect(dialog()).toContain(formatMoney(10000, 'MXN'));
    expect(dialog()).toContain(formatMoney(1500, 'USD'));
    expect(dialog()).toContain('Último clic válido');
    await click('Cerrar');
    await click('ana@example.com');
    expect(detail).toHaveBeenCalledWith(api.recovery.detail, { flow: 'cart', storeId: 'market', orderId: 'order' });
    expect(dialog()).toContain('Extra');
    expect(dialog()).toContain('Clics del período');
    expect(dialog()).toContain('Personalizado con IA');
    expect(dialog()).toContain('Plantilla de respaldo');
    await click('Cerrar');
    await click('Post-compra');
    expect(contents()).not.toContain(formatMoney(1500, 'USD'));
    await click('Ver cobros · Asistidos · 48 h');
    expect(dialog()).toContain(formatMoney(750, 'USD'));
    expect(dialog()).toContain('sin clic atribuible');
    await click('Cerrar');
    await click('ana@example.com');
    expect(dialog()).toContain('Incluye ayuda de pago');
    expect(dialog()).toContain('se combinó');
    expect(dialog()).toContain('Precio final vigente');
  });

  it('follows an alert to the failing flow, including failures when no one received a message', async () => {
    const broken = { ...facts.post.sequence[0], states: [{ step: 2, state: 'error' }] };
    client.query.mockImplementation(async (_, { series }) => response(series === 'sequence' ? [broken] : []));
    facts.post.detail.emails = [{ step: 2, label: '48 h', status: 'failed', error: 'invalid_to_address' }];
    await render('market', recoveryErrorsPath('market', 'post'));
    expect(button('Post-compra').getAttribute('aria-pressed')).toBe('true');
    expect(button('Con error (1)').getAttribute('aria-pressed')).toBe('true');
    expect(contents()).toContain('Sin destinatarios');
    expect(contents()).not.toContain('NaN');
    await click('Todas');
    await click('Ver errores de envío');
    expect(button('Con error (1)').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement.textContent).toBe('Personas');
    await click('ana@example.com');
    expect(contents()).toContain('La dirección de email no es válida');
  });

  it('distinguishes history, missing USD, tests and charges under review even with no sends', async () => {
    facts.cart.email = [];
    facts.cart.payment = [{ ...facts.cart.payment[0], usd: null }, { type: 'payment', id: 'test', test: true }, { type: 'payment', id: 'review', review: true }];
    await render();
    await act(async () => {
      const select = document.querySelector('select');
      select.value = 'all';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(client.query.mock.calls.at(-1)[1].from).toBe(0);
    expect(contents()).toContain('sin equivalente en USD');
    expect(document.querySelector('[aria-label="Resumen del período"] strong').textContent).toBe('Falta valor en USD');
    expect(contents()).toContain('1 de prueba y 1 en revisión');
    expect(contents()).toContain('Sin destinatarios');
    expect(contents()).not.toContain(formatMoney(1500, 'USD'));
  });

  it('combines only known net credits and marks the summary and affected group as partial', async () => {
    const paid = facts.cart.payment[0];
    facts.cart.payment.push({ ...paid, id: 'two', kind: 'assisted', usd: 1200 }, { ...paid, id: 'three', usd: null });
    await render();
    const summary = document.querySelector('[aria-label="Resumen del período"]');
    expect(summary.textContent).toContain(formatMoney(2700, 'USD') + ' · Parcial');
    expect(button('Ver cobros · Atribuidos · Carritos').textContent).toContain('Parcial');
    expect(button('Ver cobros · Asistidos · Carritos').textContent).not.toContain('Parcial');
  });

  it('uses inclusive business dates for past activity but marks overdue jobs by their current state', async () => {
    await render();
    const change = (field, value) => act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await change(document.querySelector('select'), 'custom');
    const [from, to] = document.querySelectorAll('input[type=date]');
    await change(from, '2020-01-01');
    expect(contents()).toContain('Elegí fechas válidas');
    await change(to, '2020-01-31');
    expect(client.query.mock.calls.at(-1)[1]).toMatchObject({
      from: startOfDate('2020-01-01', business.timeZone),
      through: startOfDate('2020-02-01', business.timeZone) - 1,
    });
    facts.cart.detail.bought = false;
    facts.cart.detail.emails = [{ step: 1, label: '40 min', status: null, dueAt: Date.UTC(2020, 1, 1) }];
    await click('ana@example.com');
    expect(contents()).toContain('Pasó la hora y no salió');
  });

  it('describes the commercial calendar and conditional help in the editor preview', () => {
    const final = popupJourney({ postPurchaseOffer: {} }).find(item => item.target === 'post-final');
    for (const step of POST_STEPS) expect(final.trigger).toContain(step.label);
    expect(final.trigger).toContain('ayuda');
    expect(final.decline).not.toContain('No salen más emails');
  });

  it('shows the confirmed result and payment time for both a main order and a post-purchase', async () => {
    const base = { ...facts.cart.detail, status: 'paid', createdAt: now, paidAt: now + 5000, deliveries: [],
      activity: { attempts: [{ kind: 'confirm', at: now }], failures: [] } };
    detail.mockReturnValue([{ ...base, _id: 'main' }, { ...base, _id: 'post', isPostPurchase: true }]);
    await render('market', '/cobros', OrdersPage);
    expect(contents().match(/Pago exitoso al primer intento/g)).toHaveLength(2);
    expect(contents()).toContain('Confirmado a las ' + formatPaymentTime(base.paidAt));
    expect(contents()).not.toMatch(/Intentó pagar|Se solicitó la confirmación|Ver historial de pago/);
  });

  it.each([
    [['email', 'incomplete', 'payment_data', 'interrupted', 'confirm'], [], 'Pago exitoso al primer intento'],
    [['wallet_unfinished', 'confirm'], [], 'Pago exitoso al primer intento'],
    [['decline_reported', 'confirm'], ['card_declined'], 'Pago exitoso tras 2 intentos'],
    [['unconfirmed', 'decline_reported', 'confirm'], ['card_declined'], 'Pago exitoso tras 3 intentos'],
    [[], [], 'Pago confirmado por Stripe'],
    [Array(12).fill('confirm'), [], 'Pago confirmado por Stripe'],
  ])('counts submitted attempts only when the history supports it (%j)', async (actions, errors, expected) => {
    const event = (kind, i) => ({ kind, at: now + i * 1000 });
    detail.mockReturnValue([{ ...facts.cart.detail, _id: 'paid', status: 'paid', createdAt: now, deliveries: [],
      activity: { attempts: actions.map(event), failures: errors.map(event) } }]);
    await render('market', '/cobros', OrdersPage);
    expect(contents()).toContain(expected);
    expect(contents()).not.toContain('Se solicitó la confirmación');
    if (actions.length > 1) expect(document.querySelector('details').open).toBe(false);
  });

  it('shows expired taps, retries and verified rejections separately from the final charge', async () => {
    const base = { ...facts.cart.detail, status: 'expired', createdAt: now, deliveries: [] };
    const email = { kind: 'email', at: now };
    const confirm = { kind: 'confirm', at: now + 3000 };
    const decline = { kind: 'card_declined', at: now + 1000 };
    detail.mockReturnValue([
      { ...base, _id: 'old' },
      { ...base, _id: 'incomplete', activity: { attempts: [email], failures: [] } },
      { ...base, _id: 'wallet', activity: { attempts: [{ kind: 'wallet_unfinished', at: now }], failures: [] } },
      { ...base, _id: 'retry', status: 'paid', activity: { attempts: [email, confirm], failures: [decline] } },
    ]);
    await render('market', '/cobros', OrdersPage);
    await click('Con actividad de pago');
    expect(contents()).toContain('Datos incompletos');
    expect(contents()).toContain('Billetera sin completar');
    expect(contents()).not.toContain('Revisá Sentry');
    expect(contents()).toContain('Vencido');
    expect(contents()).toContain('Ver historial de pago');
    expect(contents()).toContain('Intentó pagar');
    expect(contents()).toContain('Tarjeta rechazada');
    expect(contents()).toContain('Pago exitoso tras un intento fallido');
    expect(contents()).not.toContain('al primer intento');
    expect(contents()).toContain('Pagado');
    expect(contents()).not.toContain('Sin actividad registrada');
    await click('Todas');
    expect(contents()).toContain('Sin actividad registrada');
  });

  it('uses the same calendar and omission reasons in Cobros y entregas', async () => {
    const post = facts.post.detail;
    post.emails.at(-1).error = 'not_triggered';
    post.emails[0] = { label: '12 h', step: 3, status: 'skipped', error: 'promotions_paused' };
    detail.mockReturnValue([{ ...post, _id: 'order', createdAt: now, deliveries: [], postEmails: post }]);
    await render('market', '/cobros', OrdersPage);
    expect(contents()).toContain('12 h');
    expect(contents()).toContain('promocionales estaban en pausa');
    expect(contents()).toContain('Ayuda de pago');
    expect(contents()).toContain('No hubo un pago abandonado');
    expect(contents()).not.toContain('undefined');
  });
});
