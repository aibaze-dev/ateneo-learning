import { expect, it } from 'vitest';
import { needsReview, riskNotice, stripeBell } from '../src/panel/sales/risk-notice.js';

it('uses a neutral unread indicator for Radar and resolved cases, even on older unlinked Radar warnings', () => {
  const radar = { radar: true, unread: true, manual: true, status: 'new', outcome: 'Cobro sin pedido verificable' };
  const lost = { status: 'lost', unread: true };
  expect(stripeBell({ items: [radar, lost], unread: 2 })).toMatchObject({ attention: false });
  expect(needsReview(radar)).toBe(false);
  expect(riskNotice(radar)).toMatchObject({ title: 'Aviso de Radar', text: expect.stringContaining('solo un aviso') });
  expect(stripeBell({ items: [radar], usage: { paused: true } }).attention).toBe(true);
});

it('explains an inquiry and keeps review cases visible, including a withheld refund', () => {
  const item = { status: 'warning_needs_response', manual: true, outcome: 'Devolución retenida por el límite preventivo' };
  expect(stripeBell({ items: [item], unread: 0 }).attention).toBe(true);
  expect(riskNotice(item)).toMatchObject({ title: 'Consulta bancaria', text: expect.stringContaining('Todavía no hay una disputa formal'), detail: item.outcome });
  const closed = { status: 'warning_closed', currency: 'USD', refundedByAteneo: 1400 };
  expect(riskNotice(closed).detail).toMatch(/Ateneo devolvió USD\s14\.00/);
  expect(riskNotice({ status: 'warning_closed' }).detail).toBe('');
});

it('only states that Ateneo accepted the dispute when the loss and our acceptance are confirmed', () => {
  const item = { status: 'lost', acceptedByAteneoAt: 123 };
  expect(riskNotice(item).text).toContain('Ateneo aceptó el reclamo');
  expect(riskNotice(item).detail).toContain('Ya está resuelta');
  expect(riskNotice({ status: 'lost' }).text).not.toContain('aceptó');
  expect(riskNotice({ ...item, status: 'won' }).text).toContain('a tu favor');
  expect(riskNotice({ ...item, status: 'needs_response', manual: true }).text).not.toContain('aceptó');
  expect(riskNotice({ status: 'new' }).title).toBe('Aviso de Stripe');
});
