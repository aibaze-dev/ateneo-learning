import { useState } from 'react';
import { checkoutConfig } from '../../../shared/checkout-copy.js';
import { buyerAmount as formatMoney } from '../../../shared/currencies.js';
import { purchaseTheme } from '../../../shared/purchase-theme.js';
import { ExitContent } from '@/storefront/ExitIntentModal.jsx';
import { exitIntentCopy } from '@/storefront/exit-intent.js';

// The exit pop-up of the checkout as the editor shows it: it opens no session and tracks nothing.
export function ExitIntentPreview({ view, onDiscount }) {
  const [open, setOpen] = useState(true);
  if (!open) return <button type="button" className="m-5 rounded-lg border bg-card p-3" onClick={() => setOpen(true)}>Volver a abrir la vista previa</button>;
  const copy = exitIntentCopy(view, amount => formatMoney(amount, view.store.currency));
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
    <section role="dialog" aria-modal="false" aria-label={copy.title} style={purchaseTheme(view.content.style?.accentColor)} className="offer-dialog relative grid max-h-full w-full max-w-md gap-5 overflow-y-auto p-6 text-foreground">
      <button type="button" className="absolute right-3 top-3 size-11" aria-label={checkoutConfig(view).exitClose} onClick={() => setOpen(false)}>×</button>
      <ExitContent copy={copy} useCta={() => setOpen(false)} onDiscount={onDiscount} />
    </section>
  </div>;
}
