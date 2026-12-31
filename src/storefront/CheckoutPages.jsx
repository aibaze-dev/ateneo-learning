import { buyerStep, reportBuyerError } from '@/lib/sentry.js';
import './checkout.css';
import { recoveryCopy, popupOptions, postLabels, backPopupConfig, offerProductText, purchaseText } from '../../shared/purchase-copy.js';
import { checkoutConfig, checkoutText } from '../../shared/checkout-copy.js';
import { viewLanguage } from '../../shared/purchase-notices.js';
import { readQuizToken } from './quiz-session.js';
import { OrderSummary, PurchaseLanding, PurchaseResult, PurchaseSection } from '@/storefront/PostPurchaseContent.jsx';
import { paidTotal } from '../../shared/currencies.js';
import { Video } from './PurchaseVideo.jsx';
import { openedFromEmail, videoSource } from '../../shared/post-purchase.js';
import { presentationColors, purchaseTheme } from '../../shared/purchase-theme.js';
import PostPurchaseOffer from './PostPurchasePage.jsx';
import PurchaseCelebration from './PurchaseCelebration.jsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAction, useConvexAuth, useMutation, useQuery } from 'convex/react';
import { ArrowLeft, ArrowRight, Check, Gift, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api.js';
import { sessionDeadline } from '../../shared/checkout-session.js';
import { pixelAmount } from '../../shared/pixels.js';
import { useVisitorPrices, visitorPrices } from './visitor-prices.js';
import { metaArgs, reportPurchase, trackInitiateCheckout, trackPageView, trackViewContent } from '@/lib/pixel.js';
import { useStoredChat } from './useStoredChat.js';
import { useClarity } from './useClarity.js';
import { CheckoutExtras, CheckoutSummary } from './CheckoutProducts.jsx';
import CheckoutFooter from './CheckoutFooter.jsx';
import DemoPurchaseToasts from './DemoPurchaseToasts.jsx';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ErrorAlert } from '@/components/Field.jsx';
import ExitIntentModal from './ExitIntentModal.jsx';
import CheckoutPayment, { CheckoutPaymentPreview, SessionPayment, stripeKey } from './CheckoutPayment.jsx';
import './downsell.css';
import { PlainTitle, PlainDescription } from '@/storefront/PostPurchaseOfferCard.jsx';
import { Dialog, DialogContent, DialogTitle, DialogDescription, PreviewDialog } from '@/components/ui/dialog';
import { CheckoutActivityBar, CheckoutCountdown, CheckoutHeader } from './CheckoutSignals.jsx';
import { CheckoutProductHeader, CheckoutTrustGrid } from './CheckoutBoosters.jsx';
import { useStorePresence } from './useStorePresence.js';
import { useViewTracking } from './useViewTracking.js';
import { useEmailClick } from './useEmailReturn.js';
import { useQuizContact } from './useQuizContact.js';
import { returnAttempt, startCart } from './return-attempt.js';
import { attributionArgs } from './attribution.js';
import { detectPlatform } from './device-type.js';
import { countryArgs } from './visitor-country.js';
import { cardReturn, forgetCardVisit } from './card-visit.js';
import { backPath, purchaseReturn } from './store-paths.js';
import { useStoreDocument } from './useStoreDocument.js';
import { local as localStore, session as tabStore, storageKeys } from './storage.js';
import { reveal } from './reveal.js';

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


export function CheckoutView({ view, via, cartReturn, initialBuyer, preview = false, onPreviewExtras, onPreviewPay, onPreviewExit, previewState = 'ready' }) {
  const location = useLocation();
  const origin = preview ? 'direct' : location.state?.origin || 'direct';
  const copy = checkoutConfig(view);
  const { offer, content } = view;
  // Restore only available extras. The same selection drives the preview, totals and session.
  const [selection, setSelection] = useState(() => (preview ? view.previewExtras : cartReturn?.view.upsellProductIds) ?? []);
  const chosen = offer.upsells.filter(item => selection.includes(item.productId));
  const selected = chosen.map(item => item.productId);
  function changeExtras(next) {
    setSelection(next);
    if (preview) onPreviewExtras?.(next);
  }
  const [busy, setBusy] = useState(false);
  // A buyer elsewhere reads and pays every price in their own currency (visitor-prices.js).
  const prices = useVisitorPrices(view, { enabled: !preview });
  const { settled } = prices;
  const lines = [offer.main.price, ...chosen.map(item => item.price)];
  const charged = prices.charge(lines);
  // When an order exceeds the local charge limit, display all its lines in the fallback currency.
  const { money } = charged.currency === prices.currency ? prices : visitorPrices(null);
  const totalLabel = money.named(lines);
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
  const back = backPath(view, origin);
  const showExit = useRef(null);
  function returnToOffer(event) {
    if (preview || busy) event.preventDefault();
    if (busy || !copy.showExit || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (preview) onPreviewExit?.();
    else if (showExit.current?.()) event.preventDefault();
  }
  // Sends the visitor back to the step they were on; it never starts the payment.
  const exitIntent = copy.showExit && <ExitIntentModal ref={showExit} view={view} onLeave={back && (() => navigate(back))} money={money} disabled={busy} onOffer={view.downsell && popupOptions(view.content).backCheckout ? () => navigate('../oferta', { state: { ...location.state, origin, acceptOffer: true } }) : undefined} onCta={() => {
    const target = payRef.current && !payRef.current.disabled ? payRef.current : headingRef.current;
    reveal(target);
  }} />;
  useEffect(() => {
    if (preview) return;
    trackPageView(view.store.metaPixelIds, 'checkout');
    if (settled) trackInitiateCheckout(view.store.metaPixelIds, view.store.id, pixelAmount(charged.total, charged.currency));
  }, [preview, view.store.metaPixelIds, view.store.id, settled, charged.total, charged.currency]);
  const locked = busy || (preview && previewState === 'processing');
  const extras = offer.upsells.length > 0 && <CheckoutExtras items={offer.upsells} selected={selected} copy={copy}
    money={money} disabled={locked} onChange={changeExtras} />;

  const page = <div className="checkout-page checkout-main min-h-screen" style={purchaseTheme(content?.style)}>
    <CheckoutHeader copy={copy} />
    {cartReturn && <ReturnNotice language={view.store.language} ended={cartReturn.view.ended} changed={cartReturn.view.changed} />}
    <main className="checkout-layout">
      <h1 ref={headingRef} tabIndex={-1} className="sr-only">{copy.title}</h1>
      <CheckoutProductHeader product={offer.main} bonuses={offer.bonuses.length} money={money} copy={copy} />
      <CheckoutSummary offer={offer} chosen={chosen} recovered={Boolean(cartReturn)} copy={copy} money={money} totalLabel={totalLabel} />
      <div className="checkout-form-column">
        {preview
          ? <CheckoutPaymentPreview showConsent={view.postPurchaseOffer && !cartReturn} extras={extras} copy={copy} state={previewState} onPay={onPreviewPay} />
          : <CheckoutPayment onCardPaid={(id, visit) => cardReturn(navigate, id, visit)} extras={extras} origin={origin} landingBriefId={location.state?.landingBriefId} returnToken={cartReturn?.token}
              quizToken={origin === 'quiz' ? readQuizToken(view.subdomain) : undefined} initialBuyer={initialBuyer} view={view} via={via}
              selected={selected} total={charged.total} currency={charged.currency} ready={settled}
              onPayingChange={setBusy} payRef={payRef} />}
        <CheckoutActivityBar copy={copy} />
        <span className="sr-only" role="status">{copy.total} {totalLabel}</span>
        <CheckoutTrustGrid copy={copy} />
        {back && <Link onClick={returnToOffer} to={back} className="checkout-back">
          <ArrowLeft className="size-4" aria-hidden="true" />{copy.back}
        </Link>}
      </div>
    </main>
    <CheckoutFooter view={view} preview={preview} />
    {copy.notifications && <DemoPurchaseToasts key={view.subdomain} copy={copy} preview={preview} checkoutCopy={copy} placement="bottom" region={content?.activity?.noticeRegion} language={viewLanguage(view)} />}
    {!preview && exitIntent}
  </div>;
  return <CheckoutCountdown key={view.subdomain}>{page}</CheckoutCountdown>;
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
      const result = await startCart(start, attempt, { subdomain: view.subdomain, upsellProductIds: [], ...attemptArgs(attempt), via, downsell: true, finalDownsell: final, elements: true, emailOnly: true, origin, currency: charged.currency, ...detectPlatform(), ...countryArgs(), ...metaArgs(view.store), ...(cartReturn ? { returnToken: cartReturn.token } : {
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
  const theme = purchaseTheme(view.content?.style);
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
      {preview ? <CheckoutPaymentPreview showConsent={view.postPurchaseOffer && !restored} copy={checkout} session totalLabel={totalLabel(price)} onPay={onPreviewPay && (() => onPreviewPay(price))} />
        : <SessionPayment cardVisit={payment.cardVisit} hideSaveOption={payment.hideSaveOption} onCardPaid={(id, visit) => cardReturn(navigate, id, visit)} metaCapi={store.metaCapi} pixelIds={store.metaPixelIds} flow={store.id} copy={checkout}
            colors={view.content?.style} key={payment.clientSecret} clientSecret={payment.clientSecret}
            orderId={payment.orderId} sessionId={payment.sessionId} redirectProof={payment.attemptId} expiresAt={payment.expiresAt} onRenew={() => onPay(useFinal, true)}
            total={current.total} currency={current.currency} totalLabel={totalLabel(price)} askContact initialBuyer={initialBuyer}
            deliveryAttempt={payment.attemptId} requireName={payment.requireName ?? true} />}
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
              <span><ShieldCheck aria-hidden="true" />{checkout.lifetimeGuarantee}</span>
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
  const fromEmail = openedFromEmail(params);
  useLayoutEffect(() => { if (redirect || fromEmail) forgetCardVisit(); }, [params]);
  if (redirect) return <Navigate replace to={{ pathname: location.pathname, search: redirect.search }} state={redirect.state} />;
  // A stripped email link has no authority to open a different buyer's remembered order.
  const sessionId = params.get('session_id') || location.state?.purchaseSession ||
    (fromEmail ? '' : localStore.get(storageKeys.lastPurchase(subdomain)) || '');
  return <PurchaseThankYou key={sessionId} sessionId={sessionId} via={via} subdomain={subdomain} fromEmail={fromEmail} />;
}

// `?session_id=preview` is a test purchase for the store's admins: the page as a buyer would see it
// today, with no order behind it. Anyone else gets the page of a purchase that was not found.
const PREVIEW_SESSION = 'preview';

function PurchaseThankYou({ sessionId, via, subdomain, fromEmail }) {
  const navigate = useNavigate();
  const showAdditional = useCallback(id => {
    navigate('.', { replace: true, state: { purchaseSession: id } });
  }, [navigate]);
  const preview = sessionId === PREVIEW_SESSION;
  const { isAuthenticated, isLoading } = useConvexAuth();
  const purchase = useQuery(api.storefront.getDelivery, sessionId && !preview ? { sessionId } : 'skip');
  const sample = useQuery(api.storefront.previewDelivery, preview && isAuthenticated ? { subdomain } : 'skip');
  const delivery = !preview ? purchase : isLoading || isAuthenticated ? sample : null;
  // Recordings of the page of a purchase that exists, never of an admin's test purchase. By now
  // the address no longer carries the session (see purchaseReturn).
  useClarity(subdomain, !preview && Boolean(delivery));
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
  const presentation = delivery?.presentation ?? { colors: context?.content?.style, ...context?.content?.footer, language: context?.store?.language ?? '' };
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
    offer={paid && delivery.postPurchaseOffer && <PostPurchaseOffer onPaid={showAdditional} pixelIds={delivery.metaPixelIds} flow={delivery.purchaseEventId} key={delivery.postPurchaseOffer.currency} offer={delivery.postPurchaseOffer} sessionId={sessionId} via={via} paid={delivery.currency} colors={presentationColors(presentation)} ready={phase === 'done'} fromEmail={fromEmail} test={preview} />}>
    {paid && phase !== 'done' && <PurchaseCelebration productName={product?.name ?? ''} coverUrl={cover} presentation={presentation} onExitStart={() => { setHandoff(true); setPhase('leaving'); }} onDone={finishCelebration} />}
  </PurchaseResult>;
}

// Mounted only while the delivery subscription is pending. A webhook always
// takes precedence, including while the buyer is editing the retry form.
function RedirectReturn({ sessionId, proof, delivery, presentation, supportChat }) {
  const resume = useAction(api.checkout.resumeRedirect);
  const setDeliveryEmail = useMutation(api.checkout.setDeliveryEmail);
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
  async function beforeConfirm(email) {
    const current = await check();
    if (!active.current || !current || current.sessionId !== sessionId || current.orderId !== retry.orderId ||
        current.intentId !== retry.intentId || current.clientSecret !== retry.clientSecret ||
        current.revision !== retry.revision || current.total !== total || current.currency !== currency ||
        Date.now() >= sessionDeadline(retry.expiresAt)) {
      setRetry(null);
      return false;
    }
    return isPostPurchase || setDeliveryEmail({ sessionId, attemptId: proof, email });
  }
  const labels = postLabels(presentation);
  const copy = checkoutConfig({ content: presentation });
  return <PurchaseLanding presentation={presentation} storeName={storeName} title={labels.failedTitle} subtitle={copy.retryPayment}>
    <PurchaseSection>
      <div className="checkout-page space-y-6">
        <OrderSummary order={delivery} labels={{ ...labels, summaryTotal: copy.total }} />
        {isPostPurchase && <p>{labels.paymentNote}</p>}
        <SessionPayment hideSaveOption={retry.hideSaveOption} clientSecret={retry.clientSecret} sessionId={sessionId} orderId={retry.orderId} beforeConfirm={beforeConfirm}
          total={total} currency={currency} totalLabel={paidTotal(delivery)} askContact={!isPostPurchase} initialBuyer={retry.buyer} requireName={retry.requireName}
          copy={copy} colors={presentationColors(presentation)} />
      </div>
    </PurchaseSection>
  </PurchaseLanding>;
}
