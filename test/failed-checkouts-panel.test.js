// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { InternalThemeProvider } from '../src/components/InternalTheme.jsx';
import { PanelContext } from '../src/panel/PanelContext.jsx';
import { emailState } from '../src/panel/sales/recovery-status.js';
import { formatMoney, formatRate } from '../src/lib/format.js';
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
    expect(contents()).toContain('1 de prueba y 1 en revisión');
    expect(contents()).toContain('Sin destinatarios');
    expect(contents()).not.toContain(formatMoney(1500, 'USD'));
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
