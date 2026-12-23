import brand from '../config/brandData.json';
import { purchasePresentation } from '../../shared/checkout-content.js';
import { legalLinks } from '../../shared/purchase-copy.js';
import { checkoutDefaults } from '../../shared/checkout-copy.js';
import { usePreviewSection } from './PreviewEditing.jsx';

const preventNavigation = event => event.preventDefault();

export function LegalLinks({ presentation, preview = false, includeMissing = false }) {
  return legalLinks(presentation, includeMissing).map(({ url, label }) => !url ? <span key={label}>{label}</span> :
    <a key={label} href={url} target="_blank" rel="noreferrer" onClick={preview ? preventNavigation : undefined}>{label}</a>
  );
}

export default function CheckoutFooter({ view, preview = false }) {
  const edit = usePreviewSection();
  const presentation = purchasePresentation(view.content, view.store.language);
  const copy = checkoutDefaults(presentation.language);
  return <footer {...edit('checkoutLegal')} className="mx-auto max-w-3xl px-4 pb-8 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">
    <p className="font-semibold text-foreground">{brand.checkoutCopyright}</p>
    <nav aria-label={copy.legalLabel} className="mt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:underline [&_a]:underline-offset-4">
      <LegalLinks includeMissing presentation={presentation} preview={preview} />
    </nav>
  </footer>;
}
