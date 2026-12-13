import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emailState, summarize } from '../src/panel/sales/recovery-status.js';

vi.mock('convex/react', () => ({ useQuery: () => undefined }));
const { FailedCheckouts } = await import('../src/panel/sales/FailedCheckoutsPage.jsx');

const now = Date.UTC(2026, 11, 7, 12);
const HOUR = 3_600_000;
// A person whose checkout expired `hours` ago; `first`, `second` and `third` as the server returns them.
const person = (hours, first, second, { third, ...extra } = {}) => {
  const startedAt = now - hours * HOUR;
  const email = (dueAt, saved) => ({ dueAt, status: null, error: '', updatedAt: saved ? dueAt : null, personalized: false, ...saved });
  return { _id: `o${Math.random()}`, email: 'ana@example.com', name: 'Ana', startedAt, status: 'expired', bought: false, currency: 'USD', total: 1000, items: [{ name: 'Libro', role: 'main' }], attribution: null, emails: [email(startedAt + 40 * 60_000, first), email(startedAt + 24 * HOUR, second), email(startedAt + 7 * 24 * HOUR, third)], ...extra };
};
const sent = { status: 'sent' };
const html = (rows, extra = {}) => renderToStaticMarkup(createElement(FailedCheckouts, { now, data: { rows, limit: 300, untracked: 0, untrackedLimit: 100, configured: true, ...extra } }));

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
    expect(state(person(24 * 8, sent, sent, { third: { status: 'skipped', error: 'not_planned' } }), 2)).toEqual({ id: 'omitted', detail: 'su checkout venció antes de que existiera este email' });
  });

  it('adds up to the total in each email', () => {
    const rows = [person(0.2), person(2, sent), person(30, sent, sent), person(30, sent, { status: 'skipped', error: 'status_changed' }, { bought: true }), person(30, { status: 'failed', error: 'network' }, sent)];
    const summary = summarize(rows, now);
    expect(summary).toMatchObject({ total: 5, errors: 1 });
    expect(summary.emails[0]).toMatchObject({ scheduled: 1, sent: 3, error: 1 });
    expect(summary.emails[1]).toMatchObject({ scheduled: 2, sent: 2, bought: 1 });
    expect(summary.emails[2]).toMatchObject({ scheduled: 4, bought: 1 });
    for (const counts of summary.emails) expect(Object.values(counts).reduce((a, b) => a + b)).toBe(5);
  });
});

describe('«Checkouts fallidos»', () => {
  it('only watches: nothing can be sent by hand', () => {
    const page = html([person(2, sent)]);
    expect(page).toContain('Todo en orden');
    expect(page).not.toMatch(/Enviar email|Reenviar/);
    expect(page.match(/<button/g)).toHaveLength(5);
  });

  it('says what failed and why', () => {
    const page = html([person(2, sent), person(2, { status: 'failed', error: 'invalid_to_address' })]);
    expect(page).toContain('1 email no salió');
    expect(page).toContain('La dirección de email no es válida');
    expect(page).toContain('Con error (1)');
    expect(page).toContain('Tercer email');
    expect(page).toContain('en 14 días cuenta una sola vez');
    expect(page).not.toContain('Todo en orden');
  });

  it('covers the empty, unconfigured and earlier-people cases', () => {
    expect(html([])).toContain('Todavía no hay emails para enviar');
    expect(html([person(24 * 10, sent, sent)])).toContain('Nada en este período');
    const broken = html([person(0.1)], { configured: false });
    expect(broken).toContain('Los emails no están saliendo');
    expect(broken).not.toContain('Todo en orden');
    expect(html([], { untracked: 3 })).toContain('3 personas con checkouts fallidos de antes');
  });
});
