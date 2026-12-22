import { buyerStep, reportBuyerError } from '@/lib/sentry.js';
import './checkout.css';
import { defaultTexts } from '../../shared/locales/index.js';
import { recoveryCopy, popupOptions, postLabels, backPopupConfig, offerProductText, purchaseText } from '../../shared/purchase-copy.js';
import { checkoutConfig, checkoutText } from '../../shared/checkout-copy.js';
import { viewLanguage } from '../../shared/purchase-notices.js';
import { readQuizToken } from './quiz-session.js';
import { OrderSummary, PurchaseLanding, PurchaseResult, PurchaseSection } from '@/storefront/PostPurchaseContent.jsx';
import { paidTotal } from '../../shared/currencies.js';
import { Video } from './PurchaseVideo.jsx';
import { openedFromEmail, videoSource } from '../../shared/post-purchase.js';
import { purchaseTheme } from '../../shared/purchase-theme.js';
import PostPurchaseOffer from './PostPurchasePage.jsx';
import PurchaseCelebration from './PurchaseCelebration.jsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAction, useConvexAuth, useMutation, useQuery } from 'convex/react';
import { ArrowRight, Check, ChevronDown, Gift, LoaderCircle, LockKeyhole, Plus, ShieldCheck, Zap } from 'lucide-react';
import { api } from '@/lib/api.js';
import { sessionDeadline, sessionExpiresAt } from '../../shared/checkout-session.js';
import { pixelAmount } from '../../shared/pixels.js';
import { useVisitorPrices } from './visitor-prices.js';
import { metaArgs, reportPurchase, trackInitiateCheckout, trackPageView, trackViewContent } from '@/lib/pixel.js';
import { useStoredChat } from './useStoredChat.js';
import { checkoutTotals, productDiscount } from './offer-totals.js';
import { normalizeCheckout } from '../../shared/checkout-content.js';
import DemoPurchaseToasts from './DemoPurchaseToasts.jsx';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { ErrorAlert } from '@/components/Field.jsx';
import ExitIntentModal from './ExitIntentModal.jsx';
import CheckoutPayment, { CheckoutPaymentPreview, SessionPayment, stripeKey, useSessionClock } from './CheckoutPayment.jsx';
import './downsell.css';
import { PlainTitle, PlainDescription } from '@/storefront/PostPurchaseOfferCard.jsx';
import { Dialog, DialogContent, DialogTitle, DialogDescription, PreviewDialog } from '@/components/ui/dialog';
import { CheckoutActivityBar, CheckoutOfferTimer, useSimulatedCheckoutSignals } from './CheckoutSignals.jsx';
import { CheckoutProductHeader, CheckoutSpots, CheckoutTrustGrid, CheckoutUrgencyBar, useSpotsLeft, useUrgencyCountdown } from './CheckoutBoosters.jsx';
import { useStorePresence } from './useStorePresence.js';
import { useViewTracking } from './useViewTracking.js';
import { useEmailClick } from './useEmailReturn.js';
import { useQuizContact } from './useQuizContact.js';
import { returnAttempt, startCart } from './return-attempt.js';
import { attributionArgs } from './attribution.js';
import { detectPlatform } from './device-type.js';
import { countryArgs } from './visitor-country.js';
import { backPath, purchaseReturn } from './store-paths.js';
import { useStoreDocument } from './useStoreDocument.js';
import { local as localStore, session as tabStore, storageKeys } from './storage.js';

// The purchase pages: checkout, downsell offer and thank-you page. Storefront.jsx loads this
// file on demand, so a visit to the custom landing or the quiz does not download them.

// One checkout attempt per selection: retrying the same selection reuses the same order.
// `failed` asks the server for a fresh Stripe key, since Stripe replays a cached failure.
// `fresh` starts over after the session expired: that order can no longer be paid.
function useAttempt() {
  const attempt = useRef({ key: null, id: '', failed: false });
  return async (key, fresh, token, subdomain, currency) => {
    if (fresh || attempt.current.key !== key) {
      const id = await returnAttempt(token, subdomain, key, currency, fresh);
      attempt.current = { key, id, failed: false };
    }
    return attempt.current;
  };
}
const attemptArgs = attempt => ({ attemptId: attempt.id, ...(attempt.failed ? { retry: true } : {}) });

function checkoutGuarantee(copy, guarantee) {
  if (!copy.showGuarantee || !guarantee?.enabled || !guarantee.text) return '';
  return guarantee.days ? checkoutText(copy, 'guarantee', { dias: guarantee.days }) : copy.guaranteeFallback;
}

function Thumb({ src, name, className = 'size-16' }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) return <img src={src} alt="" className={`${className} shrink-0 rounded-lg object-cover`} onError={() => setFailed(true)} />;
  return <span className={`${className} checkout-thumb shrink-0 rounded-lg bg-foreground text-background`} title={name}><span aria-hidden="true">📖</span>{className.includes('h-20') && <small>{name}</small>}</span>;
}

// What a line of the order costs, the same way in the summary and in the extras: the reference
// price crossed out, the price in green and the discount in red. A bonus shows the free badge.
const DISCOUNT_BADGE = 'rounded bg-destructive/10 px-1.5 py-0.5 font-bold whitespace-nowrap text-destructive';
function LinePrices({ price, reference = 0, money, discountLabel, freeLabel, prefix = '' }) {
  const percent = freeLabel ? 0 : productDiscount(price, reference);
  return <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    {reference > (freeLabel ? 0 : price) && <del className="text-muted-foreground">{money(reference)}</del>}
    {freeLabel ? <Badge>{freeLabel}</Badge> : <strong className="checkout-positive text-sm">{prefix}{money(price)}</strong>}
    {percent > 0 && <span className={DISCOUNT_BADGE}>{discountLabel(percent)}</span>}
  </p>;
}

export function Checkout({ view, via, cartReturn }) {
  useEmailClick(view.subdomain, 'checkout', Boolean(cartReturn));
  const location = useLocation();
  const origin=location.state?.origin || 'direct';
  useStorePresence(view.subdomain, 'checkout');
  useViewTracking(view.subdomain, 'checkout', view.store.id, origin);
  useStoreDocument({ title: view.store.name });

  // The quiz already asked for name and email: the navigation brings them, the server keeps them on reload.
  const quizContact = useQuizContact(view.subdomain);
  return <CheckoutView view={view} via={via} cartReturn={cartReturn} initialBuyer={cartReturn?.view.buyer ?? location.state?.buyer ?? quizContact ?? undefined} />;
}


export function CheckoutView({ view, via, cartReturn, initialBuyer, preview = false, onPreviewExtras, onPreviewPay, previewState = 'ready' }) {
  const location = useLocation();
  const origin = preview ? 'direct' : location.state?.origin || 'direct';
  const { shoppers } = useSimulatedCheckoutSignals(view.subdomain, { preview });
  // The countdown is the real life of the Stripe session; it appears once the session exists.
  const [session, setSession] = useState(() => preview ? { expiresAt: sessionExpiresAt() * 1000 } : null);
  const { timeLeft } = useSessionClock(session);
  const copy = checkoutConfig(view);
  const t = (key, values) => checkoutText(copy, key, values);
  const { offer } = view;
  const urgencyLeft = useUrgencyCountdown(view.subdomain, copy.urgencyMinutes, { preview });
  const spots = useSpotsLeft(view.subdomain, copy.spotsLeft, { preview, minimum: copy.spotsMin, decrease: copy.spotsDecrease !== false });
  // Folded on phones when the seller asks for it; always open from the desktop layout up.
  const [summaryOpen, setSummaryOpen] = useState(Boolean(cartReturn));
  const folded = copy.compactSummary && !summaryOpen;
  // The editor's preview keeps the extras ticked in it.
  const [selected, setSelected] = useState(() => offer.upsells.filter(upsell => (preview ? view.previewExtras : cartReturn?.view.upsellProductIds)?.includes(upsell.productId)).map(upsell => upsell.productId));
  const [busy, setBusy] = useState(false);
  const content = { ...view.content, ...normalizeCheckout(view.content, viewLanguage(view)) };
  // A buyer elsewhere reads and pays every price in their own currency (visitor-prices.js).
  const { money, totalLabel, charge, settled } = useVisitorPrices(view, { enabled: !preview });
  const navigate = useNavigate();
  const headingRef = useRef(null);
  const payRef = useRef(null);
  useLayoutEffect(() => {
    const viewport = headingRef.current.ownerDocument.defaultView;
    const scrollToTop = () => viewport.scrollTo({ top: 0, behavior: 'instant' });
    scrollToTop();
    // History navigation can restore the old offset after React commits.
    let frame = viewport.requestAnimationFrame(scrollToTop);
    const onPageShow = () => {
      viewport.cancelAnimationFrame(frame);
      frame = viewport.requestAnimationFrame(scrollToTop);
    };
    viewport.addEventListener('pageshow', onPageShow);
    return () => {
      viewport.cancelAnimationFrame(frame);
      viewport.removeEventListener('pageshow', onPageShow);
    };
  }, [location.key, view.subdomain]);
  // Sends the visitor back to the step they were on; it never starts the payment.
  const exitIntent = copy.showExit && <ExitIntentModal view={view} money={money} disabled={busy} onOffer={view.downsell && popupOptions(view.content).backCheckout ? () => navigate('../oferta', { state: { ...location.state, origin, acceptOffer: true } }) : undefined} onCta={() => {
    const target = payRef.current && !payRef.current.disabled ? payRef.current : headingRef.current;
    target?.scrollIntoView({ block: 'center' });
    target?.focus();
  }} />;
  const chosen = offer.upsells.filter(upsell => selected.includes(upsell.productId));
  // Shown amounts only; the server recalculates the charge from the store.
  const { total, reference, savings } = checkoutTotals(offer, chosen);
  // What the order is charged: each of its prices in the buyer's currency, added up.
  const lines = [offer.main.price, ...chosen.map(upsell => upsell.price)];
  const charged = charge(lines);
  useEffect(() => {
    if (preview) return;
    trackPageView(view.store.metaPixelIds, 'checkout');
    if (settled) trackInitiateCheckout(view.store.metaPixelIds, view.store.id, pixelAmount(charged.total, charged.currency));
  }, [preview, view.store.metaPixelIds, view.store.id, settled, charged.total, charged.currency]);
  const discountLabel = percent => t('discount', { porcentaje: percent });
  const locked = busy || (preview && previewState === 'processing');
  const guarantee = checkoutGuarantee(copy, content.guarantee);
  const trust = copy.showTrust && <p className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
    <span className="inline-flex items-center gap-1.5"><LockKeyhole className="size-3.5" aria-hidden="true" />{copy.secure}</span>
    {guarantee && <span className="inline-flex items-center gap-1.5"><ShieldCheck className="size-3.5" aria-hidden="true" />{guarantee}</span>}
  </p>;

  // An empty text hides its piece: the seller clears it in the panel.
  const spotsOn = copy.showSpots && Boolean(copy.spotsText?.trim());
  const sealsOn = copy.showTrustGrid && copy.showTrust && ['trustPay', 'trustApproved', 'trustData', 'trustGuarantee'].some(seal => copy[`${seal}Label`]?.trim() || copy[`${seal}Text`]?.trim());
  const guaranteeOn = Boolean(guarantee);
  const mainName = offerProductText(offer.main, view.content).name;

  const offerTimer = <CheckoutOfferTimer timeLeft={!cartReturn?.view.ended && copy.showTimer && !copy.showUrgencyBar ? timeLeft : null} label={defaultTexts('promotion', view.store.language).timerLabel} />;
  const extras = offer.upsells.length > 0 && <section className="checkout-extras space-y-2 rounded-xl border bg-card p-3" aria-labelledby="checkout-extras">
    <h2 id="checkout-extras" className="flex items-center gap-2 text-sm font-semibold"><Zap className="size-4 shrink-0 text-primary" aria-hidden="true" />{copy.upsellTitle}</h2>
    {offerTimer}
    {offer.upsells.map(upsell => {
      const on = selected.includes(upsell.productId);
      return <article key={upsell.productId} className={`relative flex items-start gap-2.5 rounded-lg border p-2.5 transition-colors ${on ? 'checkout-extra-selected' : 'border-border'}`}>
        <Thumb src={upsell.coverUrl} name={upsell.name} className="size-10" />
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm leading-snug font-semibold">{upsell.name}</h3>
          <LinePrices price={upsell.price} reference={upsell.compareAtPrice} money={money} discountLabel={discountLabel} prefix="+ " />
          {upsell.description && <p className="line-clamp-2 text-xs leading-4 text-muted-foreground">{upsell.description}</p>}
          <button type="button" className="checkout-extra-button inline-flex items-center gap-1 text-left text-xs font-semibold" aria-label={`${on ? copy.added : copy.add} · ${upsell.name}`} aria-pressed={on} disabled={locked}
            onClick={() => {
              const next = on ? selected.filter(id => id !== upsell.productId) : [...selected, upsell.productId];
              setSelected(next);
              if (preview) onPreviewExtras?.(next);
            }}>
            {on ? <Check className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
            <span>{on ? copy.added : copy.add}</span>
          </button>
        </div>
      </article>;
    })}
  </section>;

  return <div className="checkout-page min-h-screen bg-muted/40" style={purchaseTheme(content.style?.accentColor)}>
    {!cartReturn?.view.ended && copy.showUrgencyBar && <CheckoutUrgencyBar copy={copy} timeLeft={urgencyLeft} />}
    <header className="border-b bg-card"><div className="mx-auto flex max-w-6xl items-center gap-2 px-5 py-4 text-sm font-semibold sm:px-6">
      <LockKeyhole className="size-4 text-primary" aria-hidden="true" />{copy.secure}
      {backPath(view, origin) && <Link onClick={event => { if (preview) event.preventDefault(); }} to={backPath(view, origin)} className="ml-auto font-normal text-muted-foreground underline underline-offset-4 hover:text-foreground">{copy.back}</Link>}
    </div></header>
    {cartReturn && <ReturnNotice language={view.store.language} ended={cartReturn.view.ended} changed={cartReturn.view.changed} />}
    {copy.showActivity && <CheckoutActivityBar shoppers={shoppers} copy={copy} />}
    <main className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-8 px-5 py-8 sm:px-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start lg:gap-12">
      <h1 ref={headingRef} tabIndex={-1} className="sr-only">{copy.title}</h1>
      {/* First on phones, above the summary; on desktop it heads the form column. The main
          product's own prices, the same ones its line in the summary shows. */}
      {copy.showProductHeader && <CheckoutProductHeader name={mainName} cover={offer.main.coverUrl} price={offer.main.price} reference={offer.main.compareAtPrice} money={money} discountLabel={discountLabel} />}
      <aside className={`checkout-sidebar min-w-0 space-y-3 lg:col-start-2 lg:row-start-1 ${copy.showProductHeader ? 'lg:row-span-2' : ''}`}>
        <section className="overflow-hidden rounded-xl border bg-card" aria-labelledby="checkout-summary">
          {copy.compactSummary ? <h2 id="checkout-summary" className={`border-b font-semibold lg:px-4 lg:py-3 ${folded ? 'max-lg:border-b-0' : ''}`}>
            <button type="button" className="checkout-summary-toggle lg:hidden" aria-expanded={!folded} aria-controls="checkout-summary-body" onClick={() => setSummaryOpen(open => !open)}>
              <span className="checkout-positive">{copy.summaryTitle}<ChevronDown className={`size-4 transition-transform ${folded ? '' : 'rotate-180'}`} aria-hidden="true" /></span>
              <strong>{totalLabel(lines)}</strong>
            </button>
            <span className="hidden lg:inline">{copy.summaryTitle}</span>
          </h2> : <h2 id="checkout-summary" className="border-b px-4 py-3 font-semibold">{copy.summaryTitle}</h2>}
          <div id="checkout-summary-body" className={`space-y-4 p-4 ${folded ? 'max-lg:hidden' : ''}`}>
            {/* Every product of the order as a card, like the extras: cover, name, prices and discount. */}
            <ul className="space-y-3">
              <li className="flex items-start gap-3">
                <Thumb src={offer.main.coverUrl} name={offer.main.name} className="h-20 w-16" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className="leading-snug font-semibold">{offer.main.name}</h3>
                  <LinePrices price={offer.main.price} reference={offer.main.compareAtPrice} money={money} discountLabel={discountLabel} />
                  {offer.bonuses.length > 0 && <Badge variant="secondary"><Gift aria-hidden="true" />{t(offer.bonuses.length === 1 ? 'oneBonus' : 'manyBonuses', { cantidad: offer.bonuses.length })}</Badge>}
                </div>
              </li>
              {offer.bonuses.map(bonus => <li key={bonus.productId} className="flex items-center gap-3">
                <Thumb src={bonus.coverUrl} name={bonus.name} className="size-12" />
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="text-sm leading-snug font-semibold">{bonus.name}</h3>
                  <LinePrices reference={bonus.referenceValue} freeLabel={copy.free} money={money} />
                </div>
              </li>)}
              {chosen.map(upsell => <li key={upsell.productId} className="flex items-center gap-3">
                <Thumb src={upsell.coverUrl} name={upsell.name} className="size-12" />
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="text-sm leading-snug font-semibold">{upsell.name}</h3>
                  <LinePrices price={upsell.price} reference={upsell.compareAtPrice} money={money} discountLabel={discountLabel} prefix="+ " />
                </div>
              </li>)}
            </ul>
            <div className="space-y-3 border-t pt-4" aria-live="polite">
              <div className="flex items-end justify-between gap-4"><span className="text-muted-foreground">{copy.total}</span>
                <span className="grid justify-items-end gap-1 text-right">
                  {savings > 0 && <span className="flex flex-wrap items-center justify-end gap-2 text-sm"><del className="text-muted-foreground">{money(reference)}</del><span className={`${DISCOUNT_BADGE} text-xs`}>{discountLabel(productDiscount(total, reference))}</span></span>}
                  <strong className="checkout-positive text-2xl font-semibold">{totalLabel(lines)}</strong>
                </span></div>
              {savings > 0 && <p className="checkout-savings rounded-lg px-3 py-2 text-center text-sm font-semibold">{t('savings', { importe: money.minus(reference, lines) })}</p>}
            </div>
          </div>
          <div className={`border-t bg-muted/40 p-4 ${folded ? 'max-lg:hidden' : ''}`}>{trust}</div>
        </section>
        {!extras && offerTimer}
      </aside>
      <section className={`min-w-0 space-y-8 lg:col-start-1 ${copy.showProductHeader ? 'lg:row-start-2' : 'lg:row-start-1'}`}>
        {preview ? <CheckoutPaymentPreview extras={extras} copy={copy} totalLabel={totalLabel(lines)} state={previewState} onPay={onPreviewPay} /> : <CheckoutPayment extras={extras} origin={origin} landingBriefId={location.state?.landingBriefId} returnToken={cartReturn?.token} quizToken={origin==='quiz'?readQuizToken(view.subdomain):undefined} initialBuyer={initialBuyer} view={view} via={via} selected={selected} total={charged.total} currency={charged.currency} ready={settled} totalLabel={totalLabel(lines)} onPayingChange={setBusy} payRef={payRef} onSession={setSession} />}
        {spotsOn || sealsOn ? <div className="checkout-reassurance">
          {spotsOn && <CheckoutSpots copy={copy} spots={spots} />}
          {sealsOn ? <CheckoutTrustGrid copy={copy} guarantee={guaranteeOn} guaranteeDays={content.guarantee.days} /> : trust}
        </div> : trust}
      </section>
    </main>
    {copy.notifications && <DemoPurchaseToasts key={view.subdomain} copy={copy} preview={preview} checkoutCopy={copy} placement="bottom" region={content.activity.noticeRegion} language={viewLanguage(view)} />}
    {(content.footer.termsUrl || content.footer.privacyUrl) && <nav className="checkout-legal" aria-label={copy.legalLabel}>
      {content.footer.privacyUrl && <a onClick={event => { if (preview) event.preventDefault(); }} href={content.footer.privacyUrl} target="_blank" rel="noreferrer">{copy.privacy}</a>}
      {content.footer.termsUrl && <a onClick={event => { if (preview) event.preventDefault(); }} href={content.footer.termsUrl} target="_blank" rel="noreferrer">{copy.terms}</a>}
    </nav>}
    {!preview && exitIntent}
  </div>;
}

// The downsell: the main product with its bonuses and without extras, at the store's
// discount. The amounts shown come from the server, which charges the same ones.
export function DownsellOffer({ view, via, cartReturn }) {
  useEmailClick(view.subdomain, 'offer', Boolean(cartReturn));
  useStorePresence(view.subdomain, 'offer');
  const { state } = useLocation();
  const origin = state?.origin || 'direct';
  useViewTracking(view.subdomain, 'checkout', view.store.id, origin);
  const quizContact = useQuizContact(view.subdomain);
  const start = useAction(api.checkout.start);
  const attemptFor = useAttempt();
  const [payment, setPayment] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { offer, store, downsell } = view;
  const { charge } = useVisitorPrices(view);
  useEffect(() => {
    trackPageView(store.metaPixelIds, 'discount');
    trackViewContent(store.metaPixelIds, 'discount');
  }, [store.metaPixelIds]);
  const productName = offerProductText(offer.main, view.content).name;
  useStoreDocument({ title: productName });

  async function pay(final, fresh = false) {
    if (busy) return;
    setBusy(true); setError('');
    const trace = buyerStep('session.start');
    if (fresh) setPayment(null);
    let attempt;
    try {
      const charged = charge(final ? downsell.finalPrice : downsell.price);
      attempt = await attemptFor(final ? 'final' : 'downsell', fresh, cartReturn?.token, view.subdomain, charged.currency);
      const result = await startCart(start, attempt, { subdomain: view.subdomain, upsellProductIds: [], ...attemptArgs(attempt), via, downsell: true, finalDownsell: final, elements: true, origin, currency: charged.currency, ...detectPlatform(), ...countryArgs(), ...metaArgs(view.store), ...(cartReturn ? { returnToken: cartReturn.token } : {
        landingBriefId: state?.landingBriefId, ...attributionArgs(view.subdomain),
        ...(origin === 'quiz' ? { quizToken: readQuizToken(view.subdomain) } : {}),
      }) });
      trackInitiateCheckout(store.metaPixelIds, store.id, pixelAmount(result.total, result.currency));
      buyerStep('session.ready', { trace, orderId: result.orderId });
      setPayment({ ...result, attemptId: attempt.id });
    } catch (failure) {
      reportBuyerError('offer-session', failure, { trace });
      if (attempt) attempt.failed = true;
      setError(postLabels(view.content, view.store?.language).startError);
    }
    finally { setBusy(false); }
  }

  return <DownsellOfferView view={view} origin={origin} payment={payment} busy={busy} error={error} onPay={pay} initialBuyer={cartReturn?.view.buyer ?? state?.buyer ?? quizContact ?? undefined} initialFinal={cartReturn?.view.finalDownsell} restored={Boolean(cartReturn)} changed={cartReturn?.view.changed} />;
}

function ReturnNotice({ language, ended, changed }) {
  const copy = recoveryCopy(language);
  return <p role="status" className="bg-card px-5 py-3 text-center text-sm font-medium">{ended ? <>{copy.ended} </> : changed ? <>{copy.changed} </> : null}{copy.review}</p>;
}

// Two different base prices can round to the same payable amount in the visitor's currency.
const lowersCharge = (before, after) => before.currency === after.currency && before.total > after.total;

function OfferPrice({ original, price, checkout, prices }) {
  const { money, totalLabel, charge } = prices;
  const discounted = lowersCharge(charge(original), charge(price));
  return <div className="offer-intro-price">
    {discounted && <del>{money(original)}</del>}
    <strong><span className="sr-only">{checkout.total} </span>{totalLabel(price)}</strong>
    {discounted && <span className="main-saving">{checkoutText(checkout, 'savings', { importe: money.minus(original, price) })}</span>}
  </div>;
}

export function DownsellOfferView({ view, initialFinal = false, restored = false, changed = false, origin = 'direct', payment, busy = false, error = '', onPay, initialBuyer, preview = false, previewFinal = false, onPreviewPay, onPreviewLeave }) {
  const { offer, store, downsell } = view;
  const copy = backPopupConfig(view);
  const checkout = checkoutConfig(view);
  const labels = postLabels(view.content, store.language);
  const prices = useVisitorPrices(view, { enabled: !preview });
  const { money, totalLabel, charge, settled } = prices;
  const navigate = useNavigate();
  const [acceptedFinal, setAcceptedFinal] = useState(null);
  const [finalOpen, setFinalOpen] = useState(previewFinal);
  const [failedCover, setFailedCover] = useState(null);
  const heading = useRef(null);
  const decline = useRef(null);
  const failure = useRef(null);
  const paying = Boolean(payment || (preview && acceptedFinal !== null));
  // A second tab may unlock the final price while this invitation is open.
  // Once payment starts keep the tier that belongs to that specific session.
  const useFinal = paying ? (acceptedFinal ?? initialFinal) : (initialFinal || acceptedFinal === true);

  useLayoutEffect(() => {
    const title = heading.current;
    if (!title) return;
    title.ownerDocument.defaultView.scrollTo({ top: 0, behavior: 'instant' });
    if (paying) title.focus({ preventScroll: true });
  }, [paying]);
  useLayoutEffect(() => {
    if (error) failure.current?.focus();
  }, [error]);

  if (!downsell) return <p className="p-6">Activá el descuento del producto principal para ver esta oferta. No se inventa un precio en la vista previa.</p>;
  const price = useFinal ? downsell.finalPrice : downsell.price;
  const percent = useFinal ? downsell.finalPercent : downsell.percent;
  const current = charge(price);
  const discounted = lowersCharge(charge(offer.main.price), current);
  const canImprove = !useFinal && lowersCharge(current, charge(downsell.finalPrice));
  const preparing = busy || !settled;
  const canPay = !preparing && (preview || Boolean(stripeKey));
  const main = offerProductText(offer.main);
  const cover = offer.main.coverUrl !== failedCover && offer.main.coverUrl;
  const coverImage = cover && <img src={cover} alt="" onError={() => setFailedCover(cover)} />;
  const bonuses = offer.bonuses.length;
  const extrasNotice = (restored || offer.upsells.length > 0) && <p className="text-sm">{copy.pageSubtitle}</p>;
  const bonusLabel = checkoutText(checkout, bonuses === 1 ? 'oneBonus' : 'manyBonuses', { cantidad: bonuses });
  const guarantee = checkoutGuarantee(checkout, view.content?.guarantee);
  const theme = purchaseTheme(view.content?.style?.accentColor);
  const back = backPath(view, origin);
  const leave = () => {
    setFinalOpen(false);
    if (preview) onPreviewLeave?.();
    else navigate(back ?? '../checkout');
  };
  function dismiss() {
    setFinalOpen(false);
    if (preview) decline.current?.focus({ preventScroll: true });
  }
  function accept(atFinalPrice) {
    setAcceptedFinal(atFinalPrice);
    setFinalOpen(false);
    if (!preview) onPay(atFinalPrice);
  }

  const priceProps = { original: offer.main.price, checkout, prices };
  const Title = preview ? PlainTitle : DialogTitle;
  const Description = preview ? PlainDescription : DialogDescription;
  const finalCard = <div className="offer-intro main-upgrade">
    <header>
      <p className="main-discount">{purchaseText(labels, 'discount', { porcentaje: downsell.finalPercent })}</p>
      <Title>{copy.finalTitle}</Title>
    </header>
    <Description>{purchaseText(copy, 'finalDiscountText', {
      porcentaje: downsell.percent, porcentajeFinal: downsell.finalPercent, producto: main.name,
    })}</Description>
    <OfferPrice {...priceProps} price={downsell.finalPrice} />
    <div className="offer-actions grid">
      <Button type="button" className="wheel-action" onClick={() => accept(true)} disabled={!canPay}>{copy.finalAccept}<ArrowRight aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" className="h-auto min-h-11 whitespace-normal" onClick={leave}>{copy.finalDecline}</Button>
    </div>
  </div>;

  return <div className="offer-page main-offer" style={theme}>
    {paying ? <main className="main-payment">
      <div className="post-payment-summary">
        {coverImage}
        <div>
          <h1 ref={heading} tabIndex={-1}>{main.name}</h1>
          {bonuses > 0 && <p className="text-sm">{bonusLabel}</p>}
          {extrasNotice}
          <OfferPrice {...priceProps} price={price} />
        </div>
      </div>
      {restored && <ReturnNotice language={store.language} changed={changed} />}
      {preview ? <CheckoutPaymentPreview copy={checkout} session totalLabel={totalLabel(price)} onPay={onPreviewPay && (() => onPreviewPay(price))} />
        : <SessionPayment metaCapi={store.metaCapi} pixelIds={store.metaPixelIds} flow={store.id} copy={checkout}
            accentColor={view.content?.style?.accentColor} key={payment.clientSecret} clientSecret={payment.clientSecret}
            orderId={payment.orderId} sessionId={payment.sessionId} redirectProof={payment.attemptId} expiresAt={payment.expiresAt} onRenew={() => onPay(useFinal, true)}
            total={current.total} currency={current.currency} totalLabel={totalLabel(price)} askContact initialBuyer={initialBuyer} />}
    </main> : <main className="offer-dialog main-invitation" aria-label={copy.pageTitle}>
      <div className="offer-intro">
        <div className="offer-intro-body" tabIndex={0} role="region" aria-label={copy.offerLabel}>
          <header>
            {restored && <ReturnNotice language={store.language} changed={changed} />}
            <h1 ref={heading}>
              {discounted && <span className="main-discount">{purchaseText(labels, 'discount', { porcentaje: percent })}</span>}
              {main.name}
            </h1>
          </header>
          {downsell.videoUrl && videoSource(downsell.videoUrl)
            ? <Video key={downsell.videoUrl} video={{ enabled: true, url: downsell.videoUrl, title: '' }} language={store.language} editKey="popupBack" labels={labels} preview={preview} />
            : coverImage && <div className="offer-intro-cover">{coverImage}</div>}
          <div className="offer-intro-details">
            {main.description && <p>{main.description}</p>}
            {bonuses > 0 && <section>
              <h2><Gift aria-hidden="true" />{bonusLabel}</h2>
              <ul>{offer.bonuses.map(bonus => <li key={bonus.productId}>
                <Check aria-hidden="true" /><span>{offerProductText(bonus).name}</span>
                {bonus.referenceValue > 0 && <del>{money(bonus.referenceValue)}</del>}
              </li>)}</ul>
            </section>}
            {extrasNotice}
          </div>
        </div>
        <div className="offer-intro-decision">
          <OfferPrice {...priceProps} price={price} />
          <div className="offer-actions grid">
            {!preview && !stripeKey && <Alert><AlertDescription>{checkout.unavailable}</AlertDescription></Alert>}
            {error && <div ref={failure} tabIndex={-1}><ErrorAlert>{error}</ErrorAlert></div>}
            <Button type="button" className="wheel-action" onClick={() => accept(useFinal)} disabled={!canPay}>
              {preparing && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              <span>{preparing ? labels.preparing : discounted ? copy.cta : checkout.renew}</span>
              {!preparing && <ArrowRight aria-hidden="true" />}
            </Button>
            {checkout.showTrust && <p className="main-trust">
              <span><LockKeyhole aria-hidden="true" />{checkout.secure}</span>
              {guarantee && <span><ShieldCheck aria-hidden="true" />{guarantee}</span>}
            </p>}
            <Button ref={decline} type="button" variant="ghost" className="h-auto min-h-11 whitespace-normal" disabled={busy || !settled}
              onClick={canImprove ? () => setFinalOpen(true) : leave}>{copy.pageDecline}</Button>
          </div>
        </div>
      </div>
    </main>}
    {back && <Link onClick={event => { if (preview) { event.preventDefault(); onPreviewLeave?.(); } }} to={back}>{checkout.back}</Link>}
    {finalOpen && canImprove && (preview
      ? <PreviewDialog aria-label={copy.finalTitle} closeLabel={copy.close} onDismiss={dismiss} className="offer-dialog main-final" style={theme}>{finalCard}</PreviewDialog>
      : <Dialog open onOpenChange={next => { if (!next) dismiss(); }}>
          <DialogContent closeLabel={copy.close} className="offer-dialog main-final" style={theme} onCloseAutoFocus={event => {
            event.preventDefault();
            if (!failure.current) decline.current?.focus({ preventScroll: true });
          }}>{finalCard}</DialogContent>
        </Dialog>)}
  </div>;
}

// The celebration plays once per purchase in this browser: a reload of the page goes straight
// to the page.
const celebratedIn = [localStore, tabStore];
const readCelebrated = sessionId => Boolean(sessionId) && celebratedIn.some(storage => storage.get(storageKeys.purchaseCelebrated(sessionId)) === '1');
export function ThankYou({ via, subdomain }) {
  useStorePresence(subdomain, 'thanks');
  const [params] = useSearchParams();
  const location = useLocation();
  const redirect = purchaseReturn(params);
  if (redirect) return <Navigate replace to={{ pathname: location.pathname, search: redirect.search }} state={redirect.state} />;
  const sessionId = params.get('session_id') || location.state?.purchaseSession || localStore.get(storageKeys.lastPurchase(subdomain)) || '';
  // The emails of the offer open the page days later, maybe on another device.
  return <PurchaseThankYou key={sessionId} sessionId={sessionId} via={via} subdomain={subdomain} fromEmail={openedFromEmail(params)} />;
}

// `?session_id=preview` is a test purchase for the store's admins: the page as a buyer would see it
// today, with no order behind it. Anyone else gets the page of a purchase that was not found.
const PREVIEW_SESSION = 'preview';

function PurchaseThankYou({ sessionId, via, subdomain, fromEmail }) {
  const preview = sessionId === PREVIEW_SESSION;
  const { isAuthenticated, isLoading } = useConvexAuth();
  const purchase = useQuery(api.storefront.getDelivery, sessionId && !preview ? { sessionId } : 'skip');
  const sample = useQuery(api.storefront.previewDelivery, preview && isAuthenticated ? { subdomain } : 'skip');
  const delivery = !preview ? purchase : isLoading || isAuthenticated ? sample : null;
  const claimPurchaseEvent = useMutation(api.postPurchase.claimPurchaseEvent);
  const finishPurchaseEvent = useMutation(api.postPurchase.finishPurchaseEvent);
  // A support conversation already open in this browser: the support card leads back to it.
  const supportChat = useStoredChat(subdomain);
  // The store's look is only needed while the purchase loads or cannot be found.
  const context = useQuery(api.storefront.getCheckout, delivery?.presentation ? 'skip' : { subdomain });
  // celebrating → leaving (the book flies to its card, the page enters) → done (offer can open).
  const [phase, setPhase] = useState(() => (fromEmail || readCelebrated(sessionId) ? 'done' : 'celebrating'));
  // Once the book has flown to the page, the page keeps its hand-off classes.
  const [handoff, setHandoff] = useState(false);
  useEffect(() => {
    // A test purchase sends no Purchase event.
    if (preview) return;
    if (!delivery) return;
    trackPageView(delivery.metaPixelIds, 'delivery');
    if (delivery.status !== 'paid') return;
    localStore.set(storageKeys.lastPurchase(subdomain), sessionId);
    reportPurchase(sessionId, delivery, claimPurchaseEvent, finishPurchaseEvent);
  }, [delivery, sessionId, preview, subdomain, claimPurchaseEvent, finishPurchaseEvent]);
  useEffect(() => {
    if (!preview && phase === 'done' && delivery?.postPurchaseOffer) trackViewContent(delivery.metaPixelIds, 'upsell');
  }, [preview, phase, delivery]);
  function finishCelebration() {
    // The celebration plays every time a test purchase is opened; in a private mode it may play again.
    for (const storage of preview ? [] : celebratedIn) storage.set(storageKeys.purchaseCelebrated(sessionId), '1');
    setPhase('done');
  }
  const presentation = delivery?.presentation ?? { accentColor: context?.content?.style?.accentColor, ...context?.content?.footer, language: context?.store?.language ?? '' };
  useStoreDocument({ language: presentation.language, title: presentation.brandName || delivery?.storeName || context?.store?.name });
  const paid = delivery?.status === 'paid';
  useEffect(() => {
    if (delivery && delivery.status !== 'pending') tabStore.remove(storageKeys.redirectProof(sessionId));
  }, [delivery?.status, sessionId]);
  useEmailClick(subdomain, 'post', !preview && paid && phase === 'done' && Boolean(delivery.postPurchaseOffer));
  useEffect(() => {
    if (!preview && paid && !delivery.deliveries?.length) reportBuyerError('delivery-empty', new Error());
  }, [preview, paid, delivery]);
  const deliveries = delivery?.deliveries ?? [];
  const product = delivery?.items?.find(item => item.role === 'main') ?? delivery?.items?.[0];
  const cover = deliveries.find(link => link.role === 'main' && link.coverUrl)?.coverUrl ?? deliveries.find(link => link.coverUrl)?.coverUrl ?? '';
  const celebrating = paid && phase === 'celebrating';
  const entrance = !paid || celebrating ? '' : `is-entering${handoff ? ' is-handoff' : ''}`;
  if (!preview && delivery?.status === 'pending' && delivery.subdomain === subdomain && stripeKey) {
    const proof = tabStore.get(storageKeys.redirectProof(sessionId));
    if (proof) return <RedirectReturn sessionId={sessionId} proof={proof} delivery={delivery} presentation={presentation} supportChat={supportChat} />;
  }
  return <PurchaseResult status={sessionId && delivery === undefined ? 'loading' : delivery?.status ?? 'missing'} presentation={presentation} storeName={delivery?.storeName ?? context?.store?.name} emailed={delivery?.emailed} deliveries={deliveries} order={paid ? { items: delivery.items, total: delivery.total, currency: delivery.currency } : null} entrance={entrance} supportChat={supportChat}
    offer={paid && delivery.postPurchaseOffer && <PostPurchaseOffer pixelIds={delivery.metaPixelIds} flow={delivery.purchaseEventId} key={delivery.postPurchaseOffer.currency} offer={delivery.postPurchaseOffer} sessionId={sessionId} via={via} paid={delivery.currency} accentColor={presentation.accentColor} ready={phase === 'done'} fromEmail={fromEmail} test={preview} />}>
    {paid && phase !== 'done' && <PurchaseCelebration productName={product?.name ?? ''} coverUrl={cover} presentation={presentation} onExitStart={() => { setHandoff(true); setPhase('leaving'); }} onDone={finishCelebration} />}
  </PurchaseResult>;
}

// Mounted only while the delivery subscription is pending. A webhook always
// takes precedence, including while the buyer is editing the retry form.
function RedirectReturn({ sessionId, proof, delivery, presentation, supportChat }) {
  const resume = useAction(api.checkout.resumeRedirect);
  const { subdomain, total, currency, isPostPurchase, storeName } = delivery;
  const [retry, setRetry] = useState(null);
  const active = useRef(false);
  const check = () => resume({ sessionId, subdomain, proof }).catch(() => null);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    let stopped = false;
    let timer;
    setRetry(null);
    check().then(result => {
      if (stopped || !result || result.sessionId !== sessionId || result.total !== total || result.currency !== currency) return;
      const remaining = sessionDeadline(result.expiresAt) - Date.now();
      if (remaining <= 0) return;
      setRetry(result);
      timer = setTimeout(() => setRetry(null), remaining);
    });
    return () => { stopped = true; clearTimeout(timer); };
  }, [sessionId, subdomain, proof, total, currency]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!retry) return <PurchaseResult status="pending" presentation={presentation} storeName={storeName} supportChat={supportChat} />;
  async function beforeConfirm() {
    const current = await check();
    if (!active.current || !current || current.sessionId !== sessionId || current.orderId !== retry.orderId ||
        current.intentId !== retry.intentId || current.clientSecret !== retry.clientSecret ||
        current.revision !== retry.revision || current.total !== total || current.currency !== currency ||
        Date.now() >= sessionDeadline(retry.expiresAt)) {
      setRetry(null);
      return false;
    }
    return true;
  }
  const labels = postLabels(presentation);
  const copy = checkoutConfig({ content: presentation });
  return <PurchaseLanding presentation={presentation} storeName={storeName} title={labels.failedTitle} subtitle={copy.retryPayment}>
    <PurchaseSection>
      <div className="checkout-page space-y-6">
        <OrderSummary order={delivery} labels={{ ...labels, summaryTotal: copy.total }} />
        {isPostPurchase && <p>{labels.paymentNote}</p>}
        <SessionPayment clientSecret={retry.clientSecret} sessionId={sessionId} orderId={retry.orderId} beforeConfirm={beforeConfirm}
          total={total} currency={currency} totalLabel={paidTotal(delivery)} askContact={!isPostPurchase} initialBuyer={retry.buyer}
          copy={copy} accentColor={presentation.accentColor} />
      </div>
    </PurchaseSection>
  </PurchaseLanding>;
}
