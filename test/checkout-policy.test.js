import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import CheckoutFooter from '../src/storefront/CheckoutFooter.jsx';
import { purchasePresentation } from '../shared/checkout-content.js';
import { checkoutDefaults } from '../shared/checkout-copy.js';
import { deliveryEmail } from '../convex/lib/email_templates';

const footer = {
  brandName: 'Manual técnico', termsUrl: 'https://example.org/terms', privacyUrl: 'https://example.org/privacy',
  refundUrl: 'https://example.org/refunds', statementDescriptor: 'TIENDA & VRF',
};
const view = { store: { name: 'VRF', language: 'es' }, content: { footer } };
const render = view => renderToStaticMarkup(createElement(CheckoutFooter, { view }));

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
    expect(html).toContain('© 2027 Ateneo Learning');
    expect(html).not.toContain(footer.brandName);
    expect(html).not.toContain('/soporte');
    expect(email.html).toContain('https://example.org/soporte');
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

  it('activates only configured policies and keeps missing policies as plain text', () => {
    const html = render({ ...view, content: { footer: { termsUrl: footer.termsUrl } } });
    expect(html).toContain('href="' + footer.termsUrl + '"');
    expect(html).toContain('<span>Política de privacidad</span>');
    expect(html).toContain('<span>Política de devoluciones</span>');
    expect(html.match(/href=/g)).toHaveLength(1);
  });

  it('shows the checkout copyright and legal labels without a support link or store name', () => {
    const html = render({ ...view, content: {} });
    expect(html).toContain('© 2027 Ateneo Learning');
    expect(html).not.toContain('Contactar a soporte');
    expect(html).not.toContain('VRF');
    expect(html).not.toContain('En tu estado de cuenta');
    for (const label of ['Términos y condiciones', 'Política de privacidad', 'Política de devoluciones']) expect(html).toContain('<span>' + label + '</span>');
    expect(html).not.toContain('href=');
  });
});
