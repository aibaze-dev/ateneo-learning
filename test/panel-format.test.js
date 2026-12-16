import { describe, expect, it } from 'vitest';
import business from '../src/config/businessData.json';
import { PANEL_LOCALE, formatClock, formatCompact, formatDate, formatDay, formatDecimal, formatElapsed, formatNumber, formatPercent, formatRate, formatWeekday } from '../src/lib/format.js';

// ICU separates some parts with non-breaking spaces; the tests read them as plain ones.
const plain = text => text.replace(/[  ]/g, ' ');

describe('numbers and dates of the panel', () => {
  it('writes every number in the Spanish of the panel', () => {
    expect(PANEL_LOCALE).toBe('es-AR');
    expect(formatNumber(12345)).toBe('12.345');
    expect(formatDecimal(2.456)).toBe('2,46');
    expect(plain(formatCompact(1500000))).toBe('1,5 M');
    // A share of a total keeps one decimal; a conversion rate, two.
    expect(plain(formatPercent(0.12345))).toMatch(/^12,3 ?%$/);
    expect(plain(formatRate(0.12345))).toMatch(/^12,35 ?%$/);
  });

  it('writes a business day without moving it to another date', () => {
    expect(formatDay('2026-12-14')).toMatch(/^14 .*dic.* 2026$/);
    expect(formatWeekday('2026-12-14')).toMatch(/^lun, 14 .*dic/);
    expect(formatDay('2026-01-01')).toMatch(/^1 .*ene.* 2026$/);
  });

  it('writes a moment in the time zone of the business', () => {
    const moment = Date.UTC(2026, 11, 14, 23, 30);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: business.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(moment);
    expect(formatClock(moment)).toBe(local);
    expect(formatDate(moment)).toMatch(/dic/);
    expect(formatDate(moment)).toContain('2026');
  });

  it('writes the time spent waiting in minutes and seconds', () => {
    expect([0, 999, 5000, 65400, 600000].map(formatElapsed)).toEqual(['0:00', '0:00', '0:05', '1:05', '10:00']);
    expect(formatElapsed(-1)).toBe('0:00');
  });
});
