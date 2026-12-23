import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CheckoutFooter from '../src/storefront/CheckoutFooter.jsx';
import { purchasePresentation } from '../shared/checkout-content.js';
import { checkoutDefaults } from '../shared/checkout-copy.js';
import { deliveryEmail } from '../convex/lib/email_templates';

const footer = {
  brandName: 'Manual técnico', termsUrl: 'https://example.org/terms', privacyUrl: 'https://example.org/privacy',
  refundUrl: 'https://example.org/refunds', statementDescriptor: 'TIENDA & VRF',
};
const view = { store: { name: 'VRF', language: 'es' }, content: { footer } };
// Match the wildcard routes from App, Storefront and LandingRoutes in both URL modes.
const at = (path, element) => createElement(Routes, null, createElement(Route, { path, element }));
const render = (view, base = '/l/vrf') => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [base + '/checkout'] },
  at(base ? '/l/:subdomain/*' : '/*', at('*', at('checkout', createElement(CheckoutFooter, { view }))))));

describe('checkout policy and support', () => {
  it('uses the same legal links and keeps the statement descriptor in the receipt only', () => {
    const html = render(view);
    const presentation = purchasePresentation(view.content, 'es');
    const email = deliveryEmail({ presentation, storeName: 'VRF', currency: 'usd', total: 1400, items: [], deliveries: [],
      buyer: { email: 'ana@example.org' }, supportUrl: 'https://example.org/soporte' });
    for (const output of [html, email.html]) {
      for (const url of [footer.termsUrl, footer.privacyUrl, footer.refundUrl]) expect(output).toContain('href="' + url + '"');
      expect(output).toContain('Política de devoluciones');
    }
    expect(html).not.toContain('TIENDA &amp; VRF');
    expect(html).not.toContain(checkoutDefaults('es').statementLabel);
    expect(email.html).toContain('TIENDA &amp; VRF');
    expect(email.text).toContain(footer.statementDescriptor);
    expect(email.text).toContain(footer.refundUrl);
    for (const output of [email.html, email.text]) {
      expect(output).toContain(checkoutDefaults('es').lifetimeGuarantee);
      expect(output).toContain(checkoutDefaults('es').refundHelp);
      expect(output).not.toContain('undefined');
    }
  });

  it.each(['', '/l/vrf'])('keeps support within %s without inventing legal links or a charge descriptor', base => {
    const html = render({ ...view, content: {} }, base);
    expect(html).toContain('href="' + base + '/soporte"');
    expect(html).toContain('Contactar a soporte');
    expect(html).toContain('VRF');
    expect(html).not.toContain('En tu estado de cuenta');
    expect(html).not.toContain('Política de devoluciones');
    expect(html.match(/href=/g)).toHaveLength(1);
  });
});
