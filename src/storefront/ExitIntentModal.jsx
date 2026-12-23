import { backPopupConfig } from '../../shared/purchase-copy.js';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { buyerAmount as formatMoney } from '../../shared/currencies.js';
import { purchaseTheme } from '../../shared/purchase-theme.js';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import BackPopupContent from './DownsellModal.jsx';
import { canShowExit, claimSessionExit, claimExitIntent, exitIntentCopy, leftDocument, watchBackIntent } from './exit-intent.js';

// The return link, mobile Back and pointer exit share one dialog and one display limit.
// `onCta` runs after the modal closes and decides where the visitor lands. `money` writes its
// amounts as the page around it does: the checkout passes the buyer's currency.
export default function ExitIntentModal({ ref, view, onCta, onOffer, onLeave, disabled = false, money = amount => formatMoney(amount, view.store.currency) }) {
  const [stage, setStage] = useState(null);
  const open = Boolean(stage);
  const afterClose = useRef(null);
  // Restore focus to the return link or the last field in use.
  const previousFocus = useRef(null);
  const scope = view.subdomain;

  const show = useCallback(() => {
    if (open || disabled || !claimSessionExit(scope)) return false;
    afterClose.current = null;
    previousFocus.current = document.activeElement;
    setStage('exit');
    return true;
  }, [scope, open, disabled]);
  useImperativeHandle(ref, () => show, [show]);

  useEffect(() => {
    if (open || disabled || !canShowExit(scope)) return;
    const root = document.documentElement;
    // On touch screens, Back is the exit gesture after the first interaction.
    if (window.matchMedia('(pointer: coarse)').matches) return watchBackIntent(window, show);
    const onLeave = event => {
      if (leftDocument(event, window) && claimExitIntent(`mouse:${scope}:checkout`)) show();
    };
    root.addEventListener('pointerleave', onLeave);
    return () => root.removeEventListener('pointerleave', onLeave);
  }, [scope, open, disabled, show]);

  const copy = exitIntentCopy(view, money);
  const accent = view.content.style?.accentColor;
  // The same look as the post-purchase modal: same palette and CTA.
  const theme = purchaseTheme(accent);
  const finish = action => { afterClose.current = action; setStage(null); };

  // The dialog stays mounted so it can hand the focus back when it closes.
  return <Dialog open={open} onOpenChange={next => { if (!next) setStage(null); }}>
    <DialogContent closeLabel={checkoutConfig(view).exitClose} className="offer-dialog" style={theme} onCloseAutoFocus={event => {
      event.preventDefault();
      const callback = afterClose.current;
      afterClose.current = null;
      if (callback) callback();
      else if (previousFocus.current?.isConnected) previousFocus.current.focus();
    }}>
      {stage === 'discount'
        ? <BackPopupContent copy={backPopupConfig(view)} Title={DialogTitle} Description={DialogDescription} onAccept={() => finish(onOffer)} onDecline={() => setStage(null)} />
        : <ExitContent copy={copy} onLeave={onLeave && (() => finish(onLeave))} useCta={() => finish(onCta)} onDiscount={onOffer && (() => setStage('discount'))} Title={DialogTitle} Description={DialogDescription} />}
    </DialogContent>
  </Dialog>;
}

export function ExitContent({ copy, useCta, onDiscount, onLeave, Title = "h2", Description = "p" }) {
  return <>
      <div className="space-y-3 pr-8">
        <p className="text-4xl leading-none" aria-hidden="true">{copy.emoji}</p>
        <Title className="text-2xl font-semibold tracking-tight">{copy.title}</Title>
        <Description className="leading-7 text-muted-foreground">{copy.intro}</Description>
      </div>
      <ul className="space-y-3">{copy.bullets.map(bullet => <li key={bullet} className="flex gap-3 text-sm leading-6"><Check className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" /><span>{bullet}</span></li>)}</ul>
      <Button type="button" size="lg" className="h-auto min-h-12 w-full py-3 text-base whitespace-normal" onClick={useCta}>{copy.button}<ArrowRight aria-hidden="true" /></Button>
      {onDiscount && <Button variant="ghost" type="button" onClick={onDiscount}>{copy.discountButton}</Button>}
      {onLeave && <Button type="button" variant="link" onClick={onLeave}>{copy.back}</Button>}
      <p className="text-center text-xs leading-5 text-muted-foreground">{copy.closing}</p>
  </>;
}
