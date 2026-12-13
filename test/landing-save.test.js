import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { landingContent } from '../convex/schema';
import { normalizeContent } from '../src/templates/content.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { createAdvancedQuizTemplate, newStep } from '../shared/quiz.js';
import { backend, signedIn, openStore, content } from './helpers';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); });

// A value for every field the schema allows, optional ones included.
function sample(validator, productId, key = '') {
  switch (validator.kind) {
    case 'object': return Object.fromEntries(Object.entries(validator.fields).map(([name, field]) => [name, sample(field, productId, name)]));
    case 'array': return [sample(validator.element, productId, key)];
    case 'record': return { [productId]: sample(validator.value, productId) };
    case 'union': { const literal = validator.members.find(member => member.kind === 'literal'); return literal ? literal.value : sample(validator.members.at(-1), productId, key); }
    case 'literal': return validator.value;
    case 'boolean': return true;
    case 'float64': return 1;
    case 'string': return /url$/i.test(key) ? 'https://example.com/file.mp4' : /color$/i.test(key) ? '#aabbcc' : `Texto de ${key}`;
    default: throw new Error(`Sin valor de ejemplo para ${validator.kind} (${key})`);
  }
}

// Every leaf of a document as `path = value`, so a dropped or changed field is named.
function leaves(value, path = '') {
  if (Array.isArray(value)) return value.flatMap((item, index) => leaves(item, `${path}[${index}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => leaves(item, path ? `${path}.${key}` : key));
  return [`${path} = ${JSON.stringify(value)}`];
}

// The schema shares one set of optional fields (label, button, note) across all sections.
// No screen edits these and no template shows them, so the save does not keep them.
const UNUSED = [
  'about.ctaText', 'about.note', 'comparison.note', 'faq.ctaText', 'faq.eyebrow', 'faq.note',
  'introduction.ctaText', 'introduction.note', 'postPurchaseBenefits.ctaText', 'postPurchaseBenefits.eyebrow', 'postPurchaseBenefits.note',
  'showcase.ctaText', 'showcase.note', 'transformation.ctaText', 'transformation.note',
  // Retired support-reply texts: still valid in stored documents, dropped on save.
  'postLabels.supportReplySubject', 'postLabels.supportReplyQuote', 'postLabels.supportReplyTitle', 'postLabels.supportReplyNote', 'postLabels.supportReplyButton',
];
// Ignore obsolete product overrides and the Stripe locale.
const used = lines => lines.filter(line => !UNUSED.includes(line.split(' = ')[0]) && !line.startsWith('offerProducts.') && !line.startsWith('checkout.paymentLocale ')).sort();

function quiz() {
  const value = createAdvancedQuizTemplate('Guía');
  value.steps = [newStep('single', 'choice'), { ...newStep('contact', 'contact'), required: true }];
  value.calculations = [];
  value.results = [{ id: 'general', default: true, title: 'Resultado', blocks: [{ id: 'offer', type: 'offer' }] }];
  return value;
}

async function fixture() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids } = await openStore(admin, { name: 'Tienda', main: { key: 'main', name: 'Ebook', price: 2700 } });
  return { t, admin, offerId, storeId, main: ids.main };
}

describe('saving a landing', () => {
  it('keeps every field of the content, on the first save and when the editor saves it again', async () => {
    const { t, admin, offerId, storeId, main } = await fixture();
    const full = sample(landingContent, main);
    // Stripe's form follows each store's language: the content only keeps 'auto' (the browser's) there.
    full.checkout.paymentLocale = 'auto';
    const save = draft => admin.mutation(api.landings.saveDraft, { storeId, subdomain: 'completa', template: 'classic', draft });
    const stored = async () => (await admin.query(api.landings.getForStore, { storeId })).draft;

    await save(full);
    const first = await stored();
    expect(leaves(first).sort()).toEqual(used(leaves(full)));
    // The landing cannot rewrite the product.
    expect(await t.run(ctx => ctx.db.get(main))).toMatchObject({ name: 'Ebook', description: 'Descripción de Ebook' });
    expect((await t.run(ctx => ctx.db.get(main))).texts).toBeUndefined();

    // The editor loads the draft through these two functions and sends the result back.
    const store = await admin.query(api.stores.sale, { id: storeId });
    await save(normalizeContent({ ...first, checkout: checkoutConfig({ content: first, checkout: store.checkout }) }));
    const reloaded = { ...first, checkout: checkoutConfig({ content: first }) };
    delete reloaded.checkout.paymentLocale;
    expect(leaves(await stored()).sort()).toEqual(leaves(reloaded).sort());
    expect((await t.run(ctx => ctx.db.get(offerId))).purchaseDraft).toBeUndefined();
    // A language picked for Stripe's form is not saved.
    await save({ ...first, checkout: { ...first.checkout, paymentLocale: 'es' } });
    expect(leaves(await stored()).sort()).toEqual(leaves(first).filter(line => !line.startsWith('checkout.paymentLocale ')).sort());
  });

  it('each save changes only its own fields of the offer, the store and the landings', async () => {
    const { t, admin, offerId, storeId } = await fixture();
    const state = () => t.run(async ctx => {
      const rows = await ctx.db.query('landings').collect();
      return { offer: await ctx.db.get(offerId), store: await ctx.db.get(storeId), classic: rows.find(row => row.template !== 'quiz'), quiz: rows.find(row => row.template === 'quiz') };
    });
    // Names of the top-level fields that differ between two versions of a document.
    const changed = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort();
    const step = async (run, expected) => {
      const before = await state();
      await run();
      const after = await state();
      expect({ offer: changed(before.offer, after.offer), store: changed(before.store, after.store), classic: changed(before.classic, after.classic), quiz: changed(before.quiz, after.quiz) }).toEqual({ offer: [], store: [], classic: [], quiz: [], ...expected });
    };
    const downsell = { enabled: true, percent: 20, modalTitle: 'Esperá', modalSubtitle: 'Una oferta', acceptText: 'Quiero', declineText: 'No', pageTitle: 'Oferta', pageSubtitle: 'Solo hoy' };
    const saveClassic = title => admin.mutation(api.landings.saveDraft, { storeId, subdomain: 'inversion', template: 'classic', draft: { ...content, hero: { ...content.hero, title } } });

    // A store with everything in place: classic landing and quiz published, and the downsell set.
    await saveClassic('Primera versión');
    await admin.mutation(api.landings.publish, { storeId });
    await admin.mutation(api.quizzes.save, { storeId, subdomain: 'inversion', quiz: quiz() });
    await admin.mutation(api.quizzes.publish, { storeId });
    await admin.mutation(api.offers.update, { id: offerId, downsell });
    expect(Object.keys((await state()).offer).sort()).toEqual(['_creationTime', '_id', 'downsell', 'name', 'postPurchase', 'purchasePublished', 'sourceLanguage', 'tracking']);
    expect(Object.keys((await state()).store).sort()).toEqual(['_creationTime', '_id', 'currency', 'language', 'offerId', 'prices', 'status', 'subdomain']);

    // Offer settings: the address, the purchase pages and the downsell stay. The store has no name of its own to change.
    await step(() => admin.mutation(api.offers.update, { id: offerId, name: 'Otro nombre', tracking: { metaPixelIds: ['1234567890', '9876543210'] } }), { offer: ['name', 'tracking'] });
    expect((await admin.query(api.stores.get, { id: storeId })).name).toBe('Otro nombre');

    // Saving the landing touches only its own draft.
    await step(() => saveClassic('Segunda versión'), { classic: ['draft'] });
    await step(() => admin.mutation(api.landings.publish, { storeId }), { offer: ['purchasePublished'], classic: ['published', 'publishedAt'] });

    // Quiz: only the quiz landing.
    const edited = quiz(); edited.steps[0].title = 'Otra pregunta';
    await step(() => admin.mutation(api.quizzes.save, { storeId, subdomain: 'inversion', quiz: edited }), { quiz: ['quizDraft'] });
    await step(() => admin.mutation(api.quizzes.publish, { storeId }), { quiz: ['publicationId', 'publishedAt'] });

    // With the classic landing unpublished, the quiz checkout keeps the published purchase pages,
    // also after the offer settings are saved again.
    await step(() => admin.mutation(api.landings.unpublish, { storeId, type: 'classic' }), { classic: ['published', 'publishedAt'] });
    await step(() => admin.mutation(api.offers.update, { id: offerId, name: 'Tercer nombre', tracking: { metaPixelIds: [] } }), { offer: ['name', 'tracking'] });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).content.hero.title).toBe('Segunda versión');
  });
});
