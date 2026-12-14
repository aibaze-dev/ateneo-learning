import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { useSpotsLeft } from '../src/storefront/CheckoutBoosters.jsx';

const Spots = props => createElement('p', null, useSpotsLeft('guia', props.start, props));

it('starts a first visit at the spots the seller set, also when they may go down to zero', () => {
  // Nothing is saved for this visitor: that is the start, not "0 left".
  expect(renderToStaticMarkup(createElement(Spots, { start: 20, minimum: 0 }))).toBe('<p>20</p>');
  expect(renderToStaticMarkup(createElement(Spots, { start: 20, minimum: 3 }))).toBe('<p>20</p>');
  expect(renderToStaticMarkup(createElement(Spots, { start: 8, minimum: 0, decrease: false }))).toBe('<p>8</p>');
});
