import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TranslationProgress from '../src/panel/offer/TranslationProgress.jsx';

const render = step => renderToStaticMarkup(createElement(TranslationProgress, { language: 'pt', step }));
// The state written next to each step, in order.
const states = html => [...html.matchAll(/>(Listo|En curso|Después)</g)].map(match => match[1]);

it('says which part of a new market is being translated, without inventing a percentage', () => {
  const offer = render('offer');
  expect(offer).toContain('Traduciendo a portugués…');
  expect(states(offer)).toEqual(['En curso', 'Después']);
  expect(offer).toContain('Traduciendo a portugués: Checkout y productos.');
  const quiz = render('quiz');
  expect(states(quiz)).toEqual(['Listo', 'En curso']);
  expect(quiz).toContain('Traduciendo a portugués: Quiz.');
  expect(offer + quiz).not.toContain('%');
});
