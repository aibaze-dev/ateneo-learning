import { expect, it } from 'vitest';
import { adCount, adDraftFrom, emptyAdDraft, parseAdDraft, sameAsSaved } from '../src/lib/ad-totals.js';

it('reads Meta counts only as whole numbers without separators', () => {
  expect(adCount('12000')).toBe(12000);
  expect(adCount(' 7 ')).toBe(7);
  for (const raw of ['12.000', '-1', '1e3', '', '3,5']) expect(adCount(raw)).toBeNull();
  expect(adCount(String(Number.MAX_SAFE_INTEGER) + '0')).toBeNull();
});

it('turns the form into save values and points at the fields that are not valid', () => {
  const draft = { spend: '253.10', impressions: '12000', clicks: '' };
  expect(parseAdDraft(draft)).toEqual({ invalid: [], values: { spend: { amount: 25310, currency: 'USD' }, impressions: 12000, clicks: null } });
  expect(parseAdDraft({ ...draft, spend: '1.999,90', clicks: '1.200' }).invalid).toEqual(['spend', 'clicks']);
  expect(parseAdDraft(emptyAdDraft()).values).toEqual({ spend: null, impressions: null, clicks: null });
});

it('fills the form from a saved row and tells when nothing changed', () => {
  const row = { campaign: '', spend: { amount: 0, currency: 'USD' }, clicks: 340, updatedAt: 1 };
  const draft = adDraftFrom(row);
  expect(draft).toEqual({ spend: '0', impressions: '', clicks: '340' });
  expect(sameAsSaved(parseAdDraft(draft).values, row)).toBe(true);
  expect(sameAsSaved(parseAdDraft({ ...draft, clicks: '341' }).values, row)).toBe(false);
  const legacy = { ...row, spend: { amount: 3200, currency: 'EUR' } };
  const preserved = parseAdDraft(adDraftFrom(legacy)).values;
  expect(preserved).not.toHaveProperty('spend');
  expect(sameAsSaved(preserved, legacy)).toBe(true);
  expect(parseAdDraft({ ...adDraftFrom(legacy), spend: '12' }).values.spend).toEqual({ amount: 1200, currency: 'USD' });
  expect(sameAsSaved(parseAdDraft(emptyAdDraft()).values, null)).toBe(true);
});
