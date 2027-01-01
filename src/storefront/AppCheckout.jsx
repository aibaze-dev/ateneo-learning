import './checkout.css';
import './app-checkout.css';
import { useEffect, useRef, useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { api } from '@/lib/api.js';
import ErrorBoundary from '@/components/ErrorBoundary.jsx';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { Button, buttonVariants } from '@/components/ui/button';
import { appReturnUrl } from '../../shared/app-checkout.js';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { sessionDeadline, sessionEnded } from '../../shared/checkout-session.js';
import { buyerAmount, paidTotal } from '../../shared/currencies.js';
import { browserLanguage, storeLocale } from '../../shared/languages.js';
import { appCheckoutCopy, postLabels } from '../../shared/purchase-copy.js';
import { presentationColors } from '../../shared/purchase-theme.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';
import { ProductCover } from './CheckoutBoosters.jsx';
import { SessionPayment, stripeKey } from './CheckoutPayment.jsx';
import { PurchaseLanding, PurchaseSection } from './PostPurchaseContent.jsx';
import { session as tabStore, storageKeys } from './storage.js';
import { useStoreDocument } from './useStoreDocument.js';

// Where a buyer pays what the app of an offer sells them, and where Stripe returns them to
// (AppCheckoutRoute.jsx mounts both; convex/app_checkout.ts answers them). The app sends the buyer
// here with a pass and gets them back with a notice: paid, failed, pending or cancelled. Neither
// page is part of a store: they record no visit and load no pixel and no session recording.

// Every way back to the app replaces the page it leaves in the history, so «back» from the app
// never lands on the return page. After a payment it does land on the payment page, which Stripe
// left behind in the history: that one shows no form and sends the buyer to the app again, with
// the same notice (PaymentPage).
const leaveTo = url => window.location.replace(url);

// Leaves once there is an address to go to. True while the buyer is on their way.
function useLeave(url) {
  const left = useRef(false);
  useEffect(() => {
    if (!url || left.current) return;
    left.current = true;
    leaveTo(url);
  }, [url]);
  return Boolean(url);
}

// `look` is how the market of the purchase presents itself ({ presentation, storeName }). A page
// only knows it while the purchase can be paid, or from what the payment page left in this tab:
// until then it speaks the language of the browser.
function textsOf(look) {
  const language = look ? look.presentation.language : browserLanguage();
  return {
    language, app: appCheckoutCopy(language), store: storefrontCopy(language),
    labels: postLabels({ language }), checkout: checkoutConfig({ content: { language } }),
  };
}
const lookOf = view => ({ presentation: view.presentation, storeName: view.storeName });
// The tab speaks the market's language and carries its name once the page knows them.
const useLookDocument = look => useStoreDocument({ language: look?.presentation.language, title: look && (look.presentation.brandName || look.storeName) });
function storedLook(sessionId) {
  try {
    const look = JSON.parse(tabStore.get(storageKeys.appCheckoutLook(sessionId)));
    return look?.presentation && typeof look.presentation === 'object' ? look : null;
  } catch { return null; }
}

// The link back to the app. It navigates by replacing this page, like every other way back.
function BackLink({ url, className, children }) {
  return <a className={className} href={url} onClick={event => { event.preventDefault(); leaveTo(url); }}>{children}</a>;
}

// One message of either page: in the look of the purchase's market when the page knows it, plain
// otherwise. `back` is the address of the link back to the app, when the message offers one.
function Message({ look, title, text, busy = false, back, children }) {
  const { language, app } = textsOf(look);
  if (look) return <PurchaseLanding presentation={look.presentation} storeName={look.storeName} title={title} busy={busy}>
    {(text || back || children) && <PurchaseSection><div className="purchase-notice">
      {text && <p role="status">{text}</p>}
      {back && <BackLink url={back} className="purchase-open purchase-notice-action">{app.back}<ArrowRight aria-hidden="true" /></BackLink>}
      {children}
    </div></PurchaseSection>}
  </PurchaseLanding>;
  return <main lang={storeLocale(language)} className="mx-auto max-w-2xl space-y-6 px-5 py-10 sm:px-6">
    <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
    {text && <p role="status" className="leading-7 text-muted-foreground">{text}</p>}
    {back && <BackLink url={back} className={buttonVariants({ variant: 'outline' })}>{app.back}</BackLink>}
    {children}
  </main>;
}

// No pass, no session, or one the server knows nothing about: nothing of any purchase is shown.
function Unavailable() {
  const { store } = textsOf();
  return <Message title={store.unavailableTitle} text={store.unavailableOffer} />;
}

function Loading() {
  const { language, store } = textsOf();
  return <main lang={storeLocale(language)} className="mx-auto max-w-2xl px-5 py-10 sm:px-6"><PageSkeleton label={store.loading} /></main>;
}

// How a purchase ended, where the page stays: it can no longer be paid (`back` leads to the app),
// or the offer's app has no address to send the buyer to.
function Outcome({ look, status, back }) {
  const { app, labels } = textsOf(look);
  if (status === 'paid') return <Message look={look} title={labels.paidTitle} />;
  if (status === 'failed') return <Message look={look} title={labels.failedTitle} text={labels.expiredText} />;
  if (status === 'pending') return <Message look={look} title={labels.pendingTitle} />;
  return <Message look={look} title={app.endedTitle} back={back} />;
}

// True once the Stripe session no longer takes a payment: at its deadline, or when the tab
// comes back after it.
function useSessionOver(expiresAt) {
  const [over, setOver] = useState(() => sessionEnded(expiresAt));
  useEffect(() => {
    const update = () => setOver(sessionEnded(expiresAt));
    update();
    const deadline = sessionDeadline(expiresAt);
    if (deadline === null) return;
    const clock = setTimeout(update, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', update);
    return () => { clearTimeout(clock); document.removeEventListener('visibilitychange', update); };
  }, [expiresAt]);
  return over;
}

// The purchase while it can be paid: what is bought, its price, the email of the first purchase
// (fixed: it is where this one is delivered) and the payment form of every other purchase page.
function OpenPayment({ pass, view }) {
  const look = lookOf(view);
  const { app, labels, checkout } = textsOf(look);
  const loadSession = useAction(api.appCheckout.session);
  const check = useMutation(api.appCheckout.check);
  const [payment, setPayment] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [paying, setPaying] = useState(false);
  const [changed, setChanged] = useState(false);
  const over = useSessionOver(view.expiresAt);
  useEffect(() => {
    if (!stripeKey) return;
    let ignore = false;
    setFailed(false);
    loadSession({ pass }).then(
      result => { if (!ignore) { if (result) setPayment(result); else setFailed(true); } },
      () => { if (!ignore) setFailed(true); },
    );
    return () => { ignore = true; };
  }, [pass, attempt, loadSession]);
  // Stripe returns to a page that is only told how the payment ended: it reads the market's
  // language and colors from what this one leaves in the tab.
  const sessionId = payment?.sessionId;
  const saved = JSON.stringify(look);
  useEffect(() => { if (sessionId) tabStore.set(storageKeys.appCheckoutLook(sessionId), saved); }, [sessionId, saved]);

  // Asked right before charging: a product that is no longer sold to this buyer, or not at this
  // price, is not charged. A check that could not be made leaves the form to say so and retry.
  async function beforeConfirm() {
    let current;
    try { current = await check({ pass }); } catch { return false; }
    if (!current) setChanged(true);
    return current;
  }

  const back = appReturnUrl(view.appUrl, 'cancelled', view.productId);
  if (over && !paying) return <Outcome look={look} status="ended" back={back} />;
  const { product, total, currency, compareAtPrice } = view;
  return <PurchaseLanding presentation={look.presentation} storeName={look.storeName} title={checkout.title}>
    <PurchaseSection><div className="checkout-page app-checkout">
      <section className="app-checkout-product" aria-labelledby="app-checkout-product">
        <ProductCover product={product} className="checkout-product-cover" />
        <div className="min-w-0">
          <h2 id="app-checkout-product">{product.name}</h2>
          {product.description && <p className="app-checkout-description line-clamp-4">{product.description}</p>}
          <p className="checkout-product-price">
            <strong>{buyerAmount(total, currency)}</strong>
            {compareAtPrice > total && <del>{buyerAmount(compareAtPrice, currency)}</del>}
          </p>
        </div>
      </section>
      {view.email && <p className="app-checkout-email"><span>{labels.supportEmail}</span><strong>{view.email}</strong></p>}
      {changed ? <div className="purchase-notice" role="alert">
        <p>{app.changed}</p>
        {back && <BackLink url={back} className="purchase-open purchase-notice-action">{app.back}<ArrowRight aria-hidden="true" /></BackLink>}
      </div> : <>
        {payment ? <SessionPayment key={payment.clientSecret} clientSecret={payment.clientSecret} sessionId={payment.sessionId} orderId={payment.orderId}
          expiresAt={payment.expiresAt} beforeConfirm={beforeConfirm} total={total} currency={currency} totalLabel={paidTotal(view)}
          copy={checkout} colors={presentationColors(look.presentation)} onPayingChange={setPaying} />
        : <div className="app-checkout-loading">
          <ErrorAlert>{failed ? checkout.sessionError : ''}</ErrorAlert>
          {failed ? <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>{checkout.retry}</Button>
          : <p role="status">{stripeKey ? checkout.loadingSecure : checkout.unavailable}</p>}
        </div>}
        <p className="app-checkout-note">{labels.paymentNote}</p>
        {back && !paying && <BackLink url={back} className="checkout-back"><ArrowLeft className="size-4" aria-hidden="true" />{app.back}</BackLink>}
      </>}
    </div></PurchaseSection>
  </PurchaseLanding>;
}

// The payment page, by what the pass of its history entry answers.
function PaymentPage({ pass }) {
  const view = useQuery(api.appCheckout.view, pass ? { pass } : 'skip');
  const open = view?.status === 'open';
  // A purchase that is settled says nothing of its market: the page keeps what it saw before.
  const seen = useRef(null);
  if (open) seen.current = lookOf(view);
  const look = seen.current;
  useLookDocument(look);
  // A page the browser restores as it was left would show its form mid-payment. It starts
  // over and asks again what became of the purchase: the pass is in this history entry.
  useEffect(() => {
    const restored = event => { if (event.persisted) window.location.reload(); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  // Paid, or charged and held for review: the app is told at once. This is also what «back»
  // from the app finds after a payment, instead of the form.
  const notice = view && !open && view.status !== 'ended' ? view.status : null;
  const leaving = useLeave(notice && appReturnUrl(view.appUrl, notice, view.productId));
  if (!pass || view === null) return <Unavailable />;
  if (view === undefined || leaving) return <Loading />;
  if (open) return <OpenPayment pass={pass} view={view} />;
  return <Outcome look={look} status={view.status} back={appReturnUrl(view.appUrl, 'cancelled', view.productId)} />;
}

// How long the return page waits for a payment Stripe took to be confirmed, and how often it asks.
const CONFIRM_WAIT_MS = 30_000;
const CONFIRM_EVERY_MS = 3_000;

// Where Stripe returns the buyer. The page asks how the payment ended and sends them back to the
// app with that notice; one still being confirmed is asked about again for a while first.
function ReturnPage({ sessionId }) {
  const ask = useAction(api.appCheckout.returnStatus);
  const [look] = useState(() => sessionId ? storedLook(sessionId) : null);
  // undefined: still asking. null: the session is not of a purchase from an app.
  const [outcome, setOutcome] = useState(undefined);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useLookDocument(look);
  useEffect(() => {
    if (!sessionId) return;
    let stopped = false, timer, last;
    const started = Date.now();
    setFailed(false);
    async function poll() {
      const answer = await ask({ sessionId }).catch(() => undefined);
      if (stopped) return;
      if (answer !== undefined) last = answer;
      const waiting = last === undefined || last?.status === 'pending';
      if (waiting && Date.now() - started < CONFIRM_WAIT_MS) timer = setTimeout(poll, CONFIRM_EVERY_MS);
      // Nothing could be asked in all that time: the page says so instead of guessing.
      else if (last === undefined) setFailed(true);
      else setOutcome(last);
    }
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [sessionId, ask, round]);
  const leaving = useLeave(outcome ? appReturnUrl(outcome.appUrl, outcome.status, outcome.productId) : null);
  const { app, labels, store } = textsOf(look);
  if (!sessionId || outcome === null) return <Unavailable />;
  if (failed) return <Message look={look} title={store.errorTitle} text={store.errorText}>
    <Button type="button" variant="outline" onClick={() => setRound(value => value + 1)}>{store.errorRetry}</Button>
  </Message>;
  if (outcome && !leaving) return <Outcome look={look} status={outcome.status} />;
  return <Message look={look} title={labels.pendingTitle} text={app.pendingText} busy />;
}

export default function AppCheckout({ returning = false, pass, sessionId }) {
  return <ErrorBoundary copy={storefrontCopy(browserLanguage())}>
    {returning ? <ReturnPage key={sessionId} sessionId={sessionId} /> : <PaymentPage key={pass} pass={pass} />}
  </ErrorBoundary>;
}
