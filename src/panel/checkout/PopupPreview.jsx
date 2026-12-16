import { useRef } from 'react';
import { ExitIntentPreview } from './ExitIntentPreview.jsx';
import { CheckoutView, DownsellOfferView } from '@/storefront/CheckoutPages.jsx';

export default function PopupPreview({ view, target, checkoutState, onTargetChange, onPreviewExtras, onPreviewPay }) {
  const checkout = useRef(null);
  const leave = () => onTargetChange('checkout');
  if (target === 'popup-back-page' || target === 'popup-offer-final') {
    return <DownsellOfferView key={target} view={view} preview previewFinal={target === 'popup-offer-final'} onPreviewPay={onPreviewPay} onPreviewLeave={leave} />;
  }
  const discount = target === 'popup-back-checkout';
  const exit = target === 'popup-exit-checkout' || checkoutState === 'exit';
  function dismiss() {
    leave();
    if (!discount) requestAnimationFrame(() => {
      const button = checkout.current?.querySelector('.checkout-pay');
      button?.scrollIntoView({ block: 'center' });
      button?.focus({ preventScroll: true });
    });
  }
  return <div ref={checkout}>
    <CheckoutView view={view} preview onPreviewPay={onPreviewPay} onPreviewExtras={onPreviewExtras} previewState={exit ? 'ready' : checkoutState} />
    {(exit || (discount && view.downsell)) && <ExitIntentPreview view={view} discount={discount} onDismiss={dismiss}
      onDiscount={() => onTargetChange('popup-back-checkout')} onOffer={() => onTargetChange('popup-back-page')} />}
    {discount && !view.downsell && <p className="fixed inset-x-0 top-0 z-50 bg-card p-6">Activá el descuento del producto principal para ver esta oferta.</p>}
  </div>;
}
