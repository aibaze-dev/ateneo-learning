import { paymentDataInvalid, walletUnfinished } from '@/lib/payment-validation.js';
import { buyerStep, reportBuyerError } from '@/lib/sentry.js';
import { CHECKOUT_DEFAULTS, PAYMENT_PREVIEW_LABELS, checkoutConfig, checkoutText } from '../../shared/checkout-copy.js';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAction, useMutation, useQuery } from 'convex/react';
import { CheckoutElementsProvider, ExpressCheckoutElement, PaymentElement, useCheckoutElements } from '@stripe/react-stripe-js/checkout';
import { loadStripe } from '@stripe/stripe-js/pure';
import { Clock, CreditCard, LoaderCircle, UserRound, Wallet } from 'lucide-react';
import { api } from '@/lib/api.js';
import { metaArgs, trackPaymentInfo, watchMetaCookies } from '@/lib/pixel.js';
import { Field, ErrorAlert } from '@/components/Field.jsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { paymentDeclined, sessionDeadline, sessionEnded } from '../../shared/checkout-session.js';
import { CheckoutEmail } from './CheckoutEmail.jsx';
import CardConsent from './CardConsent.jsx';
import { emailKey, EMAIL_PATTERN, NAME_MAX } from '../../shared/limits.js';
import { confirmCheckout, matchesCheckout } from './confirm-checkout.js';
import { returnAttempt, startCart } from './return-attempt.js';
import { session as tabStore, storageKeys } from './storage.js';
import { attributionArgs } from './attribution.js';
import { detectPlatform } from './device-type.js';
import { countryArgs } from './visitor-country.js';
import { StepNumber } from './CheckoutBoosters.jsx';
import { purchaseTheme } from '../../shared/purchase-theme.js';
import { reveal, useInvalidField } from './reveal.js';

export const stripeKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
// Stripe.js is only loaded when a payment form is actually shown.
const stripeInstances = new Map();
export const stripeFor = (locale, orderId) => {
  if (!stripeInstances.has(locale)) {
    const trace = buyerStep('stripe.loading', { orderId });
    const stripe = loadStripe(stripeKey, { locale });
    stripe.catch(error => {
      stripeInstances.delete(locale);
      reportBuyerError('stripe-sdk', error, { trace });
    });
    stripeInstances.set(locale, stripe);
  }
  return stripeInstances.get(locale);
};
// Stripe's form only takes plain colors: the accent of the checkout's palette, which is a hex.
// `colors` is what a checkout shows (`content.style`), or just its main color. One object per
// color, so the provider does not see a new appearance on every render.
const appearances = new Map();
export function stripeAppearance(colors) {
  const colorPrimary = purchaseTheme(colors)['--purchase-action'];
  if (!appearances.has(colorPrimary)) appearances.set(colorPrimary, { variables: { colorPrimary, colorText: '#202a3b', borderRadius: '10px', fontFamily: 'Arial, sans-serif', fontSizeBase: '16px' } });
  return appearances.get(colorPrimary);
}

// The icon of a section, or its number in a numbered checkout.
const stepIcon = (copy, Icon, step) => copy.numberedSteps && step ? <StepNumber value={step} /> : <Icon aria-hidden="true" />;

// Every checkout asks only for the email. A session opened by an older form can still need a name.
export function PersonalDetails({ buyer, setBuyer, disabled, formId, onBlur, requireName = false, emailInvalid = false, copy = CHECKOUT_DEFAULTS }) {
  const change = (key, value) => setBuyer(current => ({ ...current, [key]: value }));
  const wrongName = useInvalidField();
  return <fieldset disabled={disabled} onBlur={onBlur} className="checkout-personal space-y-3">
    <legend className="mb-3 flex items-center gap-3 text-2xl font-bold">{stepIcon(copy, UserRound, 1)}{copy.personalTitle}</legend>
    <div className={requireName ? 'grid gap-5 sm:grid-cols-2' : undefined}>
      <CheckoutEmail copy={copy} hint={copy.emailHint} formId={formId} value={buyer.email} disabled={disabled} invalid={emailInvalid} onChange={email => change('email', email)} />
      {requireName && <Field label={copy.nameLabel} error={wrongName.invalid ? copy.nameError : ''}>{ids => <Input {...ids} form={formId} name="name" type="text" placeholder={copy.namePlaceholder}
        autoComplete="name" required maxLength={NAME_MAX} value={buyer.name} disabled={disabled} onInvalid={wrongName.onInvalid}
        onChange={event => { change('name', event.target.value); wrongName.clear(); }} />}</Field>}
    </div>
  </fieldset>;
}

// Contact known before the form (from the quiz) fills only the fields still empty, also
// when it arrives after the form was shown. What the buyer already typed is kept.
function useBuyer(initialBuyer, requireName = false) {
  const [buyer, setBuyer] = useState({ email: '', name: '' });
  const email = typeof initialBuyer?.email === 'string' ? initialBuyer.email : '';
  const name = typeof initialBuyer?.name === 'string' ? initialBuyer.name : '';
  useEffect(() => {
    if (email || name) setBuyer(current => ({ email: current.email || email, name: current.name || name }));
  }, [email, name]);
  const sameEmail = emailKey(buyer.email) === emailKey(email);
  return [requireName || sameEmail ? buyer : { ...buyer, name: '' }, setBuyer];
}

// Keeps what the visitor typed on the pending order of `sessionId`, so a checkout abandoned
// before paying still has its contact. Saved shortly after typing stops (autofill included)
// and when the fields lose focus; the server ignores anything that is not an email.
function useBuyerDraft(sessionId, buyer) {
  const save = useMutation(api.checkout.saveBuyerDraft);
  const latest = useRef({ sessionId, buyer });
  latest.current = { sessionId, buyer };
  const sent = useRef('');
  const flush = useCallback(() => {
    const { sessionId: id, buyer: current } = latest.current;
    const email = current.email.trim();
    const name = current.name.trim();
    if (!id || !EMAIL_PATTERN.test(email)) return;
    const key = JSON.stringify([id, email, name]);
    if (key === sent.current) return;
    sent.current = key;
    save({ sessionId: id, email, name }).catch(() => { if (sent.current === key) sent.current = ''; });
  }, [save]);
  useEffect(() => {
    const timer = setTimeout(flush, 800);
    return () => clearTimeout(timer);
  }, [sessionId, buyer.email, buyer.name, flush]);
  return flush;
}

// The visual countdown never drives renewal. Wake at the real deadline or
// when resuming a background tab, without rerendering Stripe every second.
function useSessionClock(session, cart) {
  const deadline = sessionDeadline(session?.expiresAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (deadline === null) return;
    const update = () => setNow(Date.now());
    update();
    const clock = setTimeout(update, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', update);
    return () => { clearTimeout(clock); document.removeEventListener('visibilitychange', update); };
  }, [deadline]);
  const status = useQuery(api.checkout.sessionStatus, session?.sessionId ? { sessionId: session.sessionId, cart } : 'skip');
  return {
    ended: status === 'ended' || (status !== 'settled' && sessionEnded(session?.expiresAt, now)),
    changed: status === 'changed', settled: status === 'settled', checking: Boolean(cart && status == null),
  };
}

// Shown instead of the card form once the session can no longer be paid.
function SessionExpired({ copy, onRenew, extras, heading = true }) {
  return <div className="space-y-6">
    {heading && <h2 className="flex items-center gap-3 text-2xl font-bold">{stepIcon(copy, CreditCard, 2)}{copy.paymentTitle}</h2>}
    <Alert role="alert"><Clock aria-hidden="true" /><AlertDescription>{copy.expiredError}</AlertDescription></Alert>
    {extras}
    <Button type="button" className="checkout-pay h-16 w-full text-lg" onClick={onRenew}>{copy.renew}</Button>
  </div>;
}

// A recovered checkout must not show a second, Stripe-managed save option.
export const savedPaymentMethod = { enableSave: 'never', enableRedisplay: 'never' };

function paymentElements(colors, { cardVisit, hideSaveOption }) {
  return { appearance: stripeAppearance(colors), ...((cardVisit || hideSaveOption) && { savedPaymentMethod }) };
}

// The order already is in the buyer's currency, at the store's own price: Stripe converts nothing.
const ADAPTIVE_PRICING = { allowed: false };

// Link has its own express button. Keep its extra sign-up box out of the card form.
// Stripe opens the first tab: a wallet there hides the card fields, and the pay button
// then has no card to charge. Wallets stay behind the card as a fallback.
const PAYMENT_ELEMENT_OPTIONS = {
  layout: 'tabs', wallets: { link: 'never' }, fields: { billingDetails: { address: 'if_required' } },
  paymentMethodOrder: ['card', 'apple_pay', 'google_pay'],
};
// With `auto` Stripe decides by itself whether to offer Google Pay here, and on Android it left
// it out: the wallet then showed as a tab of the card form instead. `always` offers it on every
// browser that supports it, so it stays with the other express buttons.
const EXPRESS_OPTIONS = {
  buttonHeight: 44,
  layout: { maxColumns: 2, maxRows: 1, overflow: 'auto' },
  paymentMethods: { applePay: 'auto', googlePay: 'always', link: 'auto', paypal: 'never', amazonPay: 'never', klarna: 'never' },
};
const MOBILE_EXPRESS_OPTIONS = {
  ...EXPRESS_OPTIONS,
  layout: { maxColumns: 1, maxRows: 2, overflow: 'auto' },
};

// Mount at full width so Stripe can measure the buttons. Reserve no space until a wallet is available.
function ExpressPayment({ copy, disabled, onConfirm }) {
  const [available, setAvailable] = useState(false);
  const [mobile] = useState(() => window.matchMedia('(width < 64rem)'));
  const [stacked, setStacked] = useState(mobile.matches);
  useEffect(() => {
    const update = () => setStacked(mobile.matches);
    mobile.addEventListener('change', update);
    return () => mobile.removeEventListener('change', update);
  }, [mobile]);
  return <div className={available ? 'mb-4 space-y-2 border-b pb-4' : 'invisible h-0 overflow-hidden'}
    inert={!available || disabled} aria-busy={disabled}>
    <p className="text-center text-sm font-bold">{copy.expressPay}</p>
    <ExpressCheckoutElement options={stacked ? MOBILE_EXPRESS_OPTIONS : EXPRESS_OPTIONS}
      onReady={({ availablePaymentMethods: methods }) => setAvailable(Boolean(methods?.applePay || methods?.googlePay || methods?.link))}
      onLoadError={() => setAvailable(false)} onConfirm={onConfirm} />
  </div>;
}

// Avoid promising instant delivery for delayed or unfamiliar methods.
const instantMethods = new Set(['card', 'apple_pay', 'google_pay', 'paypal', 'link']);

// A new Stripe provider must start from the last verified selection. Replacing
// it mid-update would discard the queued change and unlock the old total.
const UPDATING_CART = Symbol('updating');

// Keep the same Stripe iframe while the server replaces the cart. Serialize updates and
// pick up the latest selection after each response, even if the buyer toggled back.
function useCartSync(checkout, sessionId, orderId, cart) {
  const update = useAction(api.checkout.updateExtras);
  const [synced, setSynced] = useState(cart?.initialSelection);
  const inFlight = useRef(false);
  const [failed, setFailed] = useState(null);
  const selection = cart?.selection;
  const attemptId = cart?.attemptId;
  const pending = synced !== selection;
  const error = failed !== null && failed === selection;
  useEffect(() => {
    if (!checkout || synced === selection || inFlight.current || failed === selection) return;
    // Strict Mode can replay the mount effect before React commits another render.
    const trace = buyerStep('cart.sync', { orderId });
    inFlight.current = true;
    setSynced(UPDATING_CART);
    setFailed(null);
    async function sync() {
      try {
        let saved;
        const result = await checkout.runServerUpdate(async () => {
          saved = await update({ sessionId, attemptId, upsellProductIds: JSON.parse(selection) });
          return saved;
        });
        if (result.type !== 'success' || !saved || !matchesCheckout(result.session, saved)) {
          throw result.error ?? new Error('Stripe could not refresh the checkout');
        }
        buyerStep('cart.synced', { trace });
        setSynced(selection);
      } catch (error) {
        reportBuyerError('cart-sync', error, { trace, orderId });
        setSynced(null);
        setFailed(selection);
      } finally { inFlight.current = false; }
    }
    sync();
  }, [checkout, sessionId, orderId, attemptId, selection, synced, failed, update]);
  return { pending, error, synced, retry: () => { setFailed(null); setSynced(null); } };
}

// Translators can replace a text node with markup. Keep both siblings mounted
// so React never needs the original text node as an insertBefore anchor.
function PayLabel({ copy, totalLabel, processing, loading = processing, labelRef, main = false, deferred = false }) {
  const label = main ? (deferred ? copy.deferredPay : copy.accessPay) : checkoutText(copy, 'pay', { importe: totalLabel });
  return <>
    <span hidden={!loading} aria-hidden="true"><LoaderCircle className={loading ? 'animate-spin' : undefined} /></span>
    <span ref={labelRef} className={main ? 'uppercase' : undefined}>{processing ? copy.processing : label}</span>
    {main && <span hidden={loading} aria-hidden="true" className="checkout-lock text-xl leading-none before:content-['🔒']" />}
  </>;
}

// `total` and `currency` are what the page shows the buyer it charges: the session is only
// confirmed when it charges exactly that.
function PaymentForm({ initialRetry, initialRemember = true, cardVisit, onCardPaid, onStale, sessionId, orderId, cart, expressTarget, requireName = false, onReload, redirectProof = cart?.attemptId, deliveryAttempt = cart?.attemptId, beforeConfirm, extras, metaCapi, buyer, total, currency, totalLabel, onPayingChange, pixelIds, flow, payRef, copy = CHECKOUT_DEFAULTS }) {
  const state = useCheckoutElements();
  const sync = useCartSync(state.type === 'success' ? state.checkout : null, sessionId, orderId, cart);
  // Without buyer details (post-purchase) the email comes from the session; asked only if missing.
  const [email, setEmail] = useState('');
  const askEmail = !buyer && state.type === 'success' && !state.checkout.email;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [retryNotice, setRetryNotice] = useState(initialRetry);
  const formRef = useRef(null);
  const errorRef = useRef(null);
  // A wallet left without paying gets the checkout's own words and the way out: Stripe's
  // answer asks for the details of a card the buyer never chose to type.
  function showFailure(trace, error, localError, wallet = false) {
    const message = !wallet && typeof error?.message === 'string' && error.message.trim() ? error.message : copy.confirmError;
    const retry = wallet || paymentDeclined(error);
    // A failed authentication can arrive as paymentFailed without a decline code.
    // Editing the card must leave contact, connection and session errors visible.
    const clearOnEdit = !localError && (retry || error?.code === 'paymentFailed' ||
      error?.code === 'payment_intent_authentication_failure' || error?.type === 'card_error' || paymentDataInvalid(error));
    setFailure({ trace, message, retry, localError, clearOnEdit });
  }
  useEffect(() => {
    if (!failure) return;
    // The buyer pressed pay from the bottom of the page: take them to what stopped it. A contact
    // the checkout refused shows its message under its field, as when the browser stops the form.
    const field = formRef.current?.elements.namedItem(failure.localError);
    if (field instanceof HTMLInputElement) { if (field.reportValidity()) reveal(field); }
    else reveal(errorRef.current, 'start');
    // A commit error can reach the boundary after passive effects have run.
    if (failure?.trace) queueMicrotask(() => buyerStep('payment.displayed', { trace: failure.trace }));
  }, [failure]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const changed = state.type === 'success' && !sync.pending && !matchesCheckout(state.checkout, { total, currency });
  const stale = !sync.pending && cart?.changed;
  const sessionBlocked = sync.pending || stale || cart?.checking || cart?.settled || changed || state.type !== 'success' ||
    ((beforeConfirm || state.checkout.status) && state.checkout.status?.type !== 'open');
  const blocked = sessionBlocked || loadError || !ready;
  const elementTrace = useRef(null);
  const paymentMethod = useRef();
  const paymentComplete = useRef();
  const [cardSelected, setCardSelected] = useState(false);
  const [remember, setRemember] = useState(initialRemember);
  const showChoice = Boolean(cardVisit && onCardPaid && cardSelected && deliveryAttempt);
  const [deferred, setDeferred] = useState(false);
  useLayoutEffect(() => {
    paymentMethod.current = undefined;
    paymentComplete.current = undefined;
    elementTrace.current = buyerStep('element.mount', { orderId });
  }, [orderId]);
  useEffect(() => {
    if (state.type === 'error') reportBuyerError('stripe-load', state.error, { trace: elementTrace.current, orderId });
    if (changed) reportBuyerError('stripe-total', new Error('Checkout amount or currency mismatch'), { orderId });
  }, [state.type, state.error, orderId, changed]);
  const labelRef = useRef(null);
  const submitting = useRef(false);
  const updateBrowser = useMutation(api.meta.updateBrowser);
  const refreshMeta = useRef(null);
  useEffect(() => {
    if (!metaCapi || !sessionId) return;
    const watcher = watchMetaCookies(sessionId, updateBrowser);
    refreshMeta.current = watcher.refresh;
    return () => { watcher.stop(); refreshMeta.current = null; };
  }, [sessionId, metaCapi, updateBrowser]);
  // Never wait for analytics or forward the form, Stripe payload or error message.
  const recordPaymentActivity = useMutation(api.checkout.recordPaymentActivity);
  const checkPostPurchase = useMutation(api.checkout.checkPostPurchase);
  const setDeliveryEmail = useMutation(api.checkout.setDeliveryEmail);
  function observe(kind, id) {
    try {
      if (sessionId && id) recordPaymentActivity({ sessionId, id, kind }).catch(() => {});
    } catch { /* The checkout must work even if diagnostics are unavailable. */ }
  }
  // Native validation fires before submit. The contact fields may be outside the
  // form, but belong to it via form="checkout-payment". Read validity without
  // calling checkValidity(), which would fire a second round of invalid events.
  function checkContact(event) {
    const fields = event.currentTarget.form?.elements;
    const invalidEmail = fields?.namedItem('email')?.validity.valid === false;
    const invalidName = requireName && fields?.namedItem('name')?.validity.valid === false;
    if (invalidEmail || invalidName) {
      observe(invalidEmail && invalidName ? 'contact' : invalidEmail ? 'email' : 'name', globalThis.crypto?.randomUUID?.());
    }
  }
  async function submit(expressEvent) {
    const savePaymentMethod = cardVisit && !expressEvent && paymentMethod.current === 'card'
      ? showChoice && remember : undefined;
    if (submitting.current || (expressEvent ? sessionBlocked : blocked)) {
      expressEvent?.paymentFailed();
      return;
    }
    submitting.current = true; setBusy(true); onPayingChange(true); setFailure(null); setRetryNotice(false);
    const { livemode } = state.checkout;
    const label = labelRef.current;
    const labelDom = !label?.isConnected ? 'detached' : label.childElementCount ? 'wrapped' : 'plain';
    const trace = buyerStep('payment.submit', { orderId, livemode, labelDom, method: expressEvent?.expressPaymentType ?? paymentMethod.current });
    const observationId = trace?.payment?.id ?? globalThis.crypto?.randomUUID?.();
    // A confirm call can still be stopped inside Elements. Snapshot its completeness
    // without reading the fields or blocking wallets that collect details later.
    const incomplete = !expressEvent && paymentComplete.current === false;
    // An express button opens its sheet before this point, so only the form's own tab counts.
    const tab = expressEvent ? undefined : paymentMethod.current;
    const wallet = error => walletUnfinished(error, tab);
    let step;
    function observeFailure(error, localError, returned = false) {
      if (localError === 'name' || localError === 'email') observe(localError, observationId);
      else if (step !== 'confirm') observe('interrupted', observationId);
      else if (paymentDeclined(error)) observe('decline_reported', observationId);
      else if (returned && paymentDataInvalid(error)) {
        if (!incomplete) observe('payment_data', observationId);
      } else if (returned && wallet(error)) {
        observe('wallet_unfinished', observationId);
      // Stripe answers a validation with a localized message and no code. One the checkout
      // does not recognize is already explained by the details the Payment Element was missing.
      } else if (!(returned && incomplete && error?.code == null && error?.type == null)) observe('unconfirmed', observationId);
    }
    function advance(next) {
      step = next;
      if (next === 'confirm') {
        observe(incomplete ? 'incomplete' : 'confirm', observationId);
        if (expressEvent) trackPaymentInfo(pixelIds, flow, total, currency, !buyer, { complete: true });
      }
      if (next === 'confirm' && redirectProof) tabStore.set(storageKeys.redirectProof(sessionId), redirectProof);
      buyerStep('payment.' + next, { trace });
    }
    try {
      advance('refresh_meta');
      refreshMeta.current?.();
      advance('prepare');
      const confirm = () => confirmCheckout(state.checkout, buyer, { total, currency, requireName }, email, copy, {
        onStep: advance, expressEvent, savePaymentMethod,
        // Only an order that this attempt owns can choose its recipient. A retry runs its own check.
        beforeConfirm: beforeConfirm ?? (deliveryAttempt
          ? contact => setDeliveryEmail({ sessionId, attemptId: deliveryAttempt, email: contact, ...(cardVisit && { visit: cardVisit, saveCard: Boolean(savePaymentMethod) }) })
          : !buyer && redirectProof && sessionId
            // A stale post-purchase price is never charged: the page opens the current one instead.
            ? async () => {
              const current = await checkPostPurchase({ sessionId, parentSessionId: redirectProof });
              if (!current) onStale?.();
              return current;
            }
            : undefined),
      });
      // A duplicated tab may share the proof. Never queue a second submission
      // behind the first. Stripe's single session remains the cross-device guard.
      const result = beforeConfirm && navigator.locks?.request
        ? await navigator.locks.request(`checkout-retry:${orderId}`, { ifAvailable: true }, lock => lock ? confirm() : null)
        : await confirm();
      if (!result) return;
      if (result.type === 'error') {
        if (result.localError) expressEvent?.paymentFailed({ message: result.error.message });
        observeFailure(result.error, result.localError, true);
        if (result.localError === 'changed') {
          reportBuyerError('stripe-total', new Error('Checkout amount or currency mismatch'), { trace, orderId });
        } else if (!result.localError) {
          reportBuyerError('stripe-confirm', result.error, { trace, step, livemode, orderId, returned: true });
        }
        buyerStep('payment.returned_error', { trace });
        showFailure(trace, result.error, result.localError, !result.localError && wallet(result.error));
      } else {
        if (incomplete) observe('confirm', observationId);
        buyerStep('payment.returned_success', { trace });
        if (result.type === 'success' && result.savePaymentMethod && cardVisit) onCardPaid(sessionId, cardVisit);
      }
    } catch (error) {
      expressEvent?.paymentFailed();
      observeFailure(error);
      reportBuyerError('stripe-confirm', error, { trace, step, livemode, orderId });
      buyerStep('payment.thrown', { trace });
      showFailure(trace, paymentDeclined(error) ? error : null);
    }
    finally { submitting.current = false; setBusy(false); onPayingChange(false); }
  }
  const loading = busy || cart?.checking || (sync.pending && !sync.error);
  return <form ref={formRef} id="checkout-payment" onSubmit={event => { event.preventDefault(); submit(); }} className={cart ? 'space-y-4' : 'space-y-6'} aria-busy={loading}>
    {expressTarget && state.type === 'success' && createPortal(
      <ExpressPayment copy={copy} disabled={Boolean(busy || sessionBlocked)} onConfirm={submit} />, expressTarget)}
    <section className={cart ? 'checkout-payment-card space-y-4' : 'space-y-6'}>
      <h2 className="flex items-center gap-3 text-2xl font-bold">{stepIcon(copy, CreditCard, buyer ? 2 : 0)}{copy.paymentTitle}</h2>
      {state.type === 'error' ? <ErrorAlert>{copy.loadError}</ErrorAlert> : failure?.retry
        ? <Alert ref={errorRef} tabIndex={-1} variant="destructive" className="scroll-mt-24">
          <AlertDescription><span>{failure.message}</span><strong>{copy.retryPayment}</strong></AlertDescription>
        </Alert>
        : <ErrorAlert ref={errorRef} tabIndex={-1} className="scroll-mt-24">{failure?.message}</ErrorAlert>}
      {retryNotice && <p role="alert">{copy.retryPayment}</p>}
      {askEmail && <CheckoutEmail copy={copy} hint={copy.emailHint} value={email} disabled={busy} onChange={setEmail} />}
      {state.type === 'success' && <PaymentElement options={PAYMENT_ELEMENT_OPTIONS}
        onChange={change => {
          const method = change.value?.type;
          const switched = method && paymentMethod.current && method !== paymentMethod.current;
          if (failure?.clearOnEdit && (method === 'card' || switched)) setFailure(null);
          if (retryNotice && (switched || change.complete || change.empty === false)) setRetryNotice(false);
          paymentMethod.current = method;
          if (cardVisit) setCardSelected(paymentMethod.current === 'card');
          if (cart) setDeferred(Boolean(paymentMethod.current && !instantMethods.has(paymentMethod.current)));
          paymentComplete.current = change.complete;
          trackPaymentInfo(pixelIds, flow, total, currency, !buyer, change);
        }}
        onReady={() => { buyerStep('element.ready', { trace: elementTrace.current }); setReady(true); }}
        onLoadError={event => { reportBuyerError('stripe-element', event?.error, { trace: elementTrace.current, orderId }); setLoadError(true); }} />}
      {loadError && <ErrorAlert>{copy.methodError}</ErrorAlert>}
      {!ready && state.type !== 'error' && !loadError && <p role="status" className="text-sm text-muted-foreground">{copy.loading}</p>}
      {onReload && (loadError || state.type === 'error') && <Button type="button" variant="outline" disabled={sync.synced === UPDATING_CART} onClick={() => onReload(sync.synced, remember)}>{copy.retry}</Button>}
    </section>
    {extras}
    {(changed || stale) && <ErrorAlert>{copy.changedError}</ErrorAlert>}
    {/* The buyer asks for the session at the current price. Never automatic: a lasting mismatch would open orders in a loop. */}
    {changed && onStale && <Button type="button" variant="outline" onClick={onStale}>{copy.retry}</Button>}
    {stale && <Button type="button" variant="outline" onClick={sync.retry}>{copy.retry}</Button>}
    {sync.error && <div className="space-y-3">
      <ErrorAlert>{copy.sessionError}</ErrorAlert>
      <Button type="button" variant="outline" onClick={sync.retry}>{copy.retry}</Button>
    </div>}
    {deferred && <p className="text-center text-sm text-muted-foreground" role="status">{copy.confirmedAccess}</p>}
    <Button ref={payRef} onClick={checkContact} className="checkout-pay h-16 w-full text-lg" type="submit" disabled={busy || blocked}>
      <PayLabel main={Boolean(cart)} deferred={deferred} copy={copy} totalLabel={totalLabel} processing={busy} loading={loading} labelRef={labelRef} />
    </Button>
    {showChoice && <CardConsent copy={copy} disabled={busy || blocked} remember={remember} onToggle={() => setRemember(value => !value)} />}
  </form>;
}

// `total` and `currency` are what the order is charged, in the buyer's currency. `ready` holds
// the order until that currency is known: an order opened in one is not charged in another.
export default function CheckoutPayment({ onCardPaid, view, via, selected, extras, total, currency, ready: pricesReady = true, onPayingChange, payRef, origin, quizToken, landingBriefId, returnToken, initialBuyer }) {
  const copy = checkoutConfig(view);
  const start = useAction(api.checkout.start);
  // A quiz or recovery may provide a name. Only the email is editable here.
  const [buyer, setBuyer] = useBuyer(initialBuyer);
  const [paying, setPaying] = useState(false);
  // Keep the email input mounted while Stripe loads or retries. Both Elements share one provider.
  const [expressTarget, setExpressTarget] = useState(null);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const currentAttempt = useRef(null);
  const selection = JSON.stringify([...new Set(selected)].sort());
  // Cart edits sync in place. A new currency needs a distinct Stripe session.
  const key = `${returnToken ?? ''}:${landingBriefId ?? ''}:${origin}:${quizToken||''}:${view.subdomain}:${via}:${currency}`;
  useEffect(() => {
    if (!stripeKey || !pricesReady || session?.key === key) return;
    let ignore = false;
    setError('');
    const timer = setTimeout(async () => {
      const trace = buyerStep('session.start');
      try {
        const previous = currentAttempt.current;
        // Before a session exists, removing an unavailable extra must also drop the failed cart.
        if (previous?.key !== key || (previous.failed && previous.selection !== selection)) {
          const id = await returnAttempt(returnToken, view.subdomain, 'checkout', currency, Boolean(previous?.failed || previous?.renew));
          if (ignore) return;
          currentAttempt.current = { key, id, selection };
        }
        const attempt = currentAttempt.current;
        // Reuse the pending request/session for this checkout, including retries and Strict Mode.
        // After a failure the retry asks for a fresh Stripe key: Stripe replays cached errors.
        attempt.promise ||= startCart(start, attempt, { subdomain: view.subdomain, via, upsellProductIds: JSON.parse(attempt.selection), attemptId: attempt.id, elements: true, emailOnly: true, origin, currency, ...detectPlatform(), ...countryArgs(), ...metaArgs(view.store), ...(returnToken ? { returnToken } : { ...attributionArgs(view.subdomain), quizToken, landingBriefId }), ...(attempt.failed ? { retry: true } : {}) }).catch(failure => { attempt.promise = null; attempt.failed = true; throw failure; });
        const result = await attempt.promise;
        if (ignore) return;
        const initialSelection = result.upsellProductIds ? JSON.stringify([...result.upsellProductIds].sort()) : attempt.selection;
        buyerStep('session.ready', { trace, orderId: result.orderId });
        setSession({ ...result, key, attemptId: attempt.id, initialSelection });
      } catch (failure) {
        if (ignore) return;
        reportBuyerError('checkout-session', failure, { trace });
        setError(copy.sessionError);
      }
    }, 250);
    return () => { ignore = true; clearTimeout(timer); };
  }, [key, session?.key, selection, view.subdomain, via, start, retry, origin, quizToken, copy.sessionError, pricesReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = session?.key === key;
  const live = ready ? session : null;
  const clock = useSessionClock(live, live && returnToken ? { attemptId: live.attemptId, upsellProductIds: JSON.parse(selection) } : undefined);
  const saveDraft = useBuyerDraft(live?.sessionId, buyer);
  // A new attempt is a new order and a new Stripe session; the expired one stays expired.
  function renew() { currentAttempt.current = { renew: true }; setSession(null); setRetry(value => value + 1); }
  function reloadPayment(synced, remember) {
    // Remounting Stripe retries the same session, including the buyer’s choice.
    setSession(current => ({ ...current, initialSelection: synced, initialRemember: remember }));
    setRetry(value => value + 1);
  }
  const setProcessing = value => { setPaying(value); onPayingChange(value); };
  const stripe = stripeKey ? stripeFor(copy.paymentLocale, live?.orderId) : null;
  return <div className="checkout-payment space-y-4">
    <section className="checkout-contact-card">
      <div ref={setExpressTarget} />
      <PersonalDetails buyer={buyer} setBuyer={setBuyer} disabled={paying} formId="checkout-payment" onBlur={saveDraft} copy={copy} />
    </section>
    {ready && clock.ended && !paying ? <SessionExpired copy={copy} extras={extras} onRenew={renew} /> : ready ? <CheckoutElementsProvider key={`${session.clientSecret}:${copy.paymentLocale}:${retry}`} stripe={stripe} options={{ clientSecret: session.clientSecret, elementsOptions: paymentElements(view.content?.style, session), adaptivePricing: ADAPTIVE_PRICING }}>
      <PaymentForm initialRemember={session.initialRemember} cardVisit={session.cardVisit} onCardPaid={onCardPaid} expressTarget={expressTarget} onReload={reloadPayment} orderId={session.orderId} extras={extras} cart={{ selection, initialSelection: session.initialSelection, attemptId: session.attemptId, changed: clock.changed, settled: clock.settled, checking: clock.checking }} sessionId={session.sessionId} metaCapi={view.store.metaCapi} copy={copy} total={total} currency={currency} buyer={buyer} onPayingChange={setProcessing} payRef={payRef} pixelIds={view.store.metaPixelIds} flow={view.store.id} />
    </CheckoutElementsProvider> : <div className="space-y-4">
      <section className="checkout-payment-card space-y-4">
        <h2 className="flex items-center gap-3 text-2xl font-bold">{stepIcon(copy, CreditCard, 2)}{copy.paymentTitle}</h2>
        <ErrorAlert>{error}</ErrorAlert>
        <p className="text-sm text-muted-foreground" role="status">{!stripeKey ? copy.unavailable : !error ? copy.loadingSecure : ''}</p>
        {error && <Button variant="outline" onClick={() => setRetry(value => value + 1)}>{copy.retry}</Button>}
      </section>
      {extras}
      <Button className="checkout-pay h-16 w-full text-lg" disabled><PayLabel main copy={copy} /></Button>
    </div>}
  </div>;
}

// Payment Element for a session that was already created (downsell and post-purchase offers).
// `askContact` shows the personal details form; without it the session already knows the buyer.
// With `sessionId`, `expiresAt` and `onRenew`, an expired session is replaced by a button that
// asks the page for a new one. The wallets go above the form, as in the main checkout, except
// on a legacy session (`requireName`) that still needs a name the wallet cannot supply.
// `deliveryAttempt` saves the recipient before charging; never for a post-purchase, which inherits it.
export function SessionPayment({ initialRetry, cardVisit, hideSaveOption, onCardPaid, onStale, clientSecret, sessionId, orderId, redirectProof, deliveryAttempt, beforeConfirm, metaCapi, expiresAt, onRenew, total, currency, totalLabel, askContact = false, requireName = false, initialBuyer, pixelIds, flow, onPayingChange = () => {}, copy = CHECKOUT_DEFAULTS, colors }) {
  const [buyer, setBuyer] = useBuyer(initialBuyer, requireName);
  const [paying, setPayingState] = useState(false);
  const clock = useSessionClock(sessionId ? { sessionId, expiresAt } : null);
  // Only where this form asks for the contact; otherwise the session already has it.
  const saveDraft = useBuyerDraft(askContact ? sessionId : undefined, buyer);
  const ended = Boolean(onRenew) && clock.ended && !paying;
  const setPaying = value => { setPayingState(value); onPayingChange(value); };
  const stripe = stripeKey ? stripeFor(copy.paymentLocale, orderId) : null;
  const [expressTarget, setExpressTarget] = useState(null);
  return <div className="space-y-8 rounded-xl border bg-card p-5 sm:p-6">
    {/* Without a box of its own, the slot adds no gap while no wallet is available. */}
    {!requireName && <div ref={setExpressTarget} className="contents" />}
    {askContact && <PersonalDetails requireName={requireName} buyer={buyer} setBuyer={setBuyer} disabled={paying} formId="checkout-payment" onBlur={saveDraft} copy={copy} />}
    {ended ? <SessionExpired copy={copy} onRenew={onRenew} heading={false} /> : <CheckoutElementsProvider key={clientSecret} stripe={stripe} options={{ clientSecret, elementsOptions: paymentElements(colors, { cardVisit, hideSaveOption }), adaptivePricing: ADAPTIVE_PRICING }}>
      <PaymentForm initialRetry={initialRetry} cardVisit={cardVisit} onCardPaid={onCardPaid} onStale={onStale} expressTarget={requireName ? null : expressTarget} requireName={requireName} orderId={orderId} sessionId={sessionId} redirectProof={redirectProof} deliveryAttempt={deliveryAttempt} beforeConfirm={beforeConfirm} metaCapi={metaCapi} copy={copy} total={total} currency={currency} buyer={askContact ? buyer : null} totalLabel={totalLabel} onPayingChange={setPaying} pixelIds={pixelIds} flow={flow} />
    </CheckoutElementsProvider>}
  </div>;
}

// The preview mounts no Stripe provider, creates no orders and sends no analytics.
export function CheckoutPaymentPreview({ copy, totalLabel, extras, state = 'ready', askContact = true, onPay, session = false, showConsent = false }) {
  const [buyer, setBuyer] = useState({ email: '', name: '' });
  const [remember, setRemember] = useState(true);
  const paymentLabels = PAYMENT_PREVIEW_LABELS[copy.paymentLocale] ?? PAYMENT_PREVIEW_LABELS.en;
  const messages = { loading: copy.loading, loadingSecure: copy.loadingSecure, unavailable: copy.unavailable, error: copy.confirmError, loadError: copy.loadError, methodError: copy.methodError, sessionError: copy.sessionError, changedError: copy.changedError };
  const showCard = !['loadingSecure', 'unavailable', 'sessionError', 'loadError'].includes(state);
  // Every checkout offers the wallets above its form; a post-purchase has no contact below them.
  const express = <div className="mb-4 flex items-center justify-center gap-2 rounded-lg border bg-muted py-3 text-sm font-bold">
    <Wallet className="size-4" aria-hidden="true" />{copy.expressPay}
  </div>;
  return <div className={session ? 'space-y-8 rounded-xl border bg-card p-5 sm:p-6' : 'checkout-payment space-y-4'}>
    {!askContact && express}
    {askContact && <section className={session ? undefined : 'checkout-contact-card'}>
      {express}
      <PersonalDetails buyer={buyer} setBuyer={setBuyer} copy={copy} disabled={state === 'processing'} emailInvalid={state === 'emailError'} />
    </section>}
    <section className={session ? 'space-y-6' : 'checkout-payment-card space-y-4'}>
      <h2 className="flex items-center gap-3 text-2xl font-bold">{stepIcon(copy, CreditCard, askContact ? 2 : 0)}{copy.paymentTitle}</h2>
      {messages[state] && (['loading', 'loadingSecure', 'unavailable'].includes(state) ? <p role="status" className="text-sm text-muted-foreground">{messages[state]}</p> : <ErrorAlert>{messages[state]}</ErrorAlert>)}
      {state === 'sessionError' && <Button type="button" variant="outline">{copy.retry}</Button>}
      {showCard && <div className="space-y-4 rounded-xl border p-4">
        {/* The selected method, in the accent as Stripe draws its active tab. */}
        <p className="checkout-method-tab inline-flex items-center gap-2 rounded-lg border-2 border-primary px-3 py-2 text-sm font-semibold text-primary"><CreditCard aria-hidden="true" />{paymentLabels[0]}</p>
        <Field label={paymentLabels[1]}>{ids => <Input {...ids} disabled placeholder="1234 1234 1234 1234" />}</Field>
        <div className="grid grid-cols-2 gap-3">{paymentLabels.slice(2, 4).map((label, index) => <Field key={label} label={label}>{ids => <Input {...ids} disabled placeholder={index === 0 ? paymentLabels[4] : 'CVC'} />}</Field>)}</div>
      </div>}
    </section>
    {extras}
    <Button className="checkout-pay h-auto min-h-16 w-full whitespace-normal text-lg" type="button" disabled={!onPay || state !== 'ready'} onClick={() => onPay()}>
      <PayLabel main={!session} copy={copy} totalLabel={totalLabel} processing={state === 'processing'} />
    </Button>
    {showConsent && showCard && state !== 'loading' && <CardConsent copy={copy} disabled={state === 'processing'} remember={remember} onToggle={() => setRemember(value => !value)} />}
  </div>;
}
