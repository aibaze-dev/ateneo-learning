import { checkoutConfig } from '../../../shared/checkout-copy.js';
import { backPopupConfig, popupOptions } from '../../../shared/purchase-copy.js';
import { purchaseTheme } from '../../../shared/purchase-theme.js';
import { PreviewDialog } from '@/components/ui/dialog';
import { ExitContent } from '@/storefront/ExitIntentModal.jsx';
import BackPopupContent from '@/storefront/DownsellModal.jsx';
import { PlainTitle, PlainDescription } from '@/storefront/PostPurchaseOfferCard.jsx';
import { exitIntentCopy } from '@/storefront/exit-intent.js';
import { backPath } from '@/storefront/store-paths.js';
import { visitorPrices } from '@/storefront/visitor-prices.js';

export function ExitIntentPreview({ view, discount, onDismiss, onDiscount, onOffer }) {
  const copy = exitIntentCopy(view, visitorPrices(null).money);
  const back = backPopupConfig(view);
  const canDiscount = view.downsell && popupOptions(view.content).backCheckout;
  return <PreviewDialog className="offer-dialog" style={purchaseTheme(view.content.style?.accentColor)}
    aria-label={discount ? back.modalTitle : copy.title} closeLabel={checkoutConfig(view).exitClose} onDismiss={onDismiss}>
    {discount
      ? <BackPopupContent copy={back} Title={PlainTitle} Description={PlainDescription} onAccept={onOffer} onDecline={onDismiss} />
      : <ExitContent copy={copy} Title={PlainTitle} Description={PlainDescription} useCta={onDismiss} onLeave={backPath(view, 'direct') ? onDismiss : undefined} onDiscount={canDiscount ? onDiscount : undefined} />}
  </PreviewDialog>;
}
