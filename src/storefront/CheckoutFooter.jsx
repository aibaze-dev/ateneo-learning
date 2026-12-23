import { Link } from 'react-router-dom';
import { purchasePresentation } from '../../shared/checkout-content.js';
import { legalLinks, postLabels } from '../../shared/purchase-copy.js';
import { checkoutDefaults } from '../../shared/checkout-copy.js';
import { usePreviewSection } from './PreviewEditing.jsx';

const preventNavigation = event => event.preventDefault();

export function LegalLinks({ presentation, preview = false }) {
  return legalLinks(presentation).map(({ url, label }) =>
    <a key={label} href={url} target="_blank" rel="noreferrer" onClick={preview ? preventNavigation : undefined}>{label}</a>
  );
}

export default function CheckoutFooter({ view, preview = false }) {
  const edit = usePreviewSection();
  const presentation = purchasePresentation(view.content, view.store.language);
  const { brandName, language } = presentation;
  const labels = postLabels(presentation);
  const copy = checkoutDefaults(language);
  return <footer {...edit('checkoutLegal')} className="mx-auto max-w-3xl px-4 pb-8 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">
    <p className="font-semibold text-foreground">{brandName || view.store.name}</p>
    <nav aria-label={copy.legalLabel} className="mt-2 flex flex-wrap items-center justify-center gap-x-5 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:underline [&_a]:underline-offset-4">
      <Link to="../soporte" target="_blank" rel="noreferrer" onClick={preview ? preventNavigation : undefined}>{labels.supportLink}</Link>
      <LegalLinks presentation={presentation} preview={preview} />
    </nav>
  </footer>;
}
