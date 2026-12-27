import { checkoutDefaults } from '../../shared/checkout-copy.js';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useConvex, useMutation, useQuery } from 'convex/react';
import { ArrowLeft, Bookmark, Check, LifeBuoy, Link2, LoaderCircle, Mail, MessageSquarePlus, Send } from 'lucide-react';
import { api } from '@/lib/api.js';
import { PageSkeleton } from '@/components/Field.jsx';
import { PurchaseLanding } from '@/storefront/PostPurchaseContent.jsx';
import { postLabels, purchaseText, supportChatCopy } from '../../shared/purchase-copy.js';
import { browserLanguage, storeLocale } from '../../shared/languages.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';
import { EMAIL_MAX, EMAIL_PATTERN, MESSAGE_MAX, MESSAGE_MIN } from '../../shared/limits.js';
import { chatLink, forgetChat, isChatKey, readChat, readEmail, saveChat, saveEmail } from './support-chat.js';
import { useNewReplies } from './useNewReplies.js';
import { local, storageKeys } from './storage.js';
import { useStoreDocument } from './useStoreDocument.js';


// Public support page of a store, linked from the purchase email and the thank-you page.
// The first message opens a conversation (contactRequests); from then on it is a chat with the
// store, live on both sides. Messages live in Convex; this browser keeps only the chat's private
// key and the email (support-chat.js). The answer emails link here with `?chat=<key>`, and the
// chat offers that same link to save: the buyer comes back to the answer without the email.
export default function SupportPage({ subdomain }) {
  const data = useQuery(api.contactRequests.page, { subdomain });
  // The purchase this browser last showed tells whose email the form starts with. Asked once and
  // never in the way: without an answer the form starts as it did.
  const convex = useConvex();
  const [purchaseEmail, setPurchaseEmail] = useState('');
  useEffect(() => {
    const sessionId = local.get(storageKeys.lastPurchase(subdomain));
    if (!sessionId) return;
    let current = true;
    convex.query(api.contactRequests.purchaseEmail, { subdomain, sessionId }).then(email => { if (current && email) setPurchaseEmail(email); }, () => {});
    return () => { current = false; };
  }, [convex, subdomain]);
  const create = useMutation(api.contactRequests.create);
  const send = useMutation(api.contactRequests.send);
  const [params, setParams] = useSearchParams();
  const [chat, setChat] = useState(() => {
    const fromLink = params.get('chat');
    return isChatKey(fromLink) ? fromLink : readChat(subdomain);
  });
  // A key from an email link is kept here and taken out of the address, so it is not shared by accident.
  useEffect(() => {
    const fromLink = params.get('chat');
    if (fromLink === null) return;
    if (isChatKey(fromLink)) saveChat(subdomain, fromLink);
    const next = new URLSearchParams(params);
    next.delete('chat');
    setParams(next, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const thread = useQuery(api.contactRequests.thread, chat ? { subdomain, chat } : 'skip');
  // A key the server no longer accepts (another store, a changed secret) opens the form again.
  // While the store itself is unavailable (data null) the key is kept for when it comes back.
  useEffect(() => { if (chat && thread === null && data) { forgetChat(subdomain, chat); setChat(''); } }, [chat, thread, data, subdomain]);
  const replies = useNewReplies(subdomain, chat ? thread : null);

  async function onCreate(fields) {
    const result = await create({ subdomain, ...fields });
    saveEmail(subdomain, fields.email);
    if (result?.chat) { saveChat(subdomain, result.chat); setChat(result.chat); }
    return result;
  }
  return <SupportView data={data} thread={chat ? thread : null} initialEmail={purchaseEmail || readEmail(subdomain)} onSend={onCreate}
    link={chatLink(chat)} firstNew={replies.firstNew} unread={replies.unread}
    onReply={message => send({ subdomain, chat, message })}
    onNewChat={() => { forgetChat(subdomain, chat); setChat(''); }} />;
}

// The page itself: `data` undefined while loading, null when the store is not available.
// `initialEmail` is the email of the purchase when the server knows it, else the one last used here.
// `thread` is the open conversation (undefined while it loads, null without one), `link` the
// address that opens it anywhere, `firstNew` its first unread answer and `unread` how many came
// with the tab in the background.
export function SupportView({ data, thread = null, initialEmail = '', link = '', firstNew, unread = 0, onSend, onReply, onNewChat }) {
  const labels = postLabels(data?.presentation);
  const ids = useId();
  const [email, setEmail] = useState(initialEmail);
  // The purchase email may come once the form is on screen: it never replaces what the buyer typed.
  const typedEmail = useRef(false);
  useEffect(() => { if (initialEmail && !typedEmail.current) setEmail(initialEmail); }, [initialEmail]);
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // After the first try to send, each field says what is wrong with it, and keeps saying it live.
  const [tried, setTried] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const emailField = useRef(null);
  const messageField = useRef(null);

  // Every text of the page follows the store's language: the editable labels (postLabels) and
  // the fixed ones (supportChatCopy). Only the messages people write stay as written.
  const language = data ? data.presentation.language || 'en' : browserLanguage();
  const fixed = supportChatCopy(language);
  const policy = checkoutDefaults(language);
  // A tab left in the background says in its title that the store answered.
  const heading = unread ? `(${unread}) ${fixed.newReply}` : labels.supportPageTitle;
  useStoreDocument({ language, title: data ? `${heading} · ${data.presentation.brandName || data.storeName}` : undefined });

  if (data === undefined) return <main className="mx-auto max-w-2xl px-5 py-10 sm:px-6"><PageSkeleton label={storefrontCopy(language).loading} /></main>;
  if (data === null) return <main className="mx-auto max-w-2xl space-y-6 px-5 py-10 sm:px-6">
    <h1 className="text-3xl font-semibold tracking-tight">{storefrontCopy(language).unavailableTitle}</h1>
    <p className="leading-7 text-muted-foreground">{fixed.unavailableText}</p>
  </main>;

  const trimmed = message.trim();
  const emailOk = EMAIL_PATTERN.test(email.trim());
  const messageOk = trimmed.length >= MESSAGE_MIN && trimmed.length <= MESSAGE_MAX;
  const emailError = tried && !emailOk ? fixed.emailInvalid : '';
  const messageError = tried && !messageOk ? purchaseText(fixed, 'messageShort', { minimo: MESSAGE_MIN, faltan: MESSAGE_MIN - trimmed.length }) : '';

  async function onSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!emailOk || !messageOk) {
      setTried(true);
      (emailOk ? messageField : emailField).current?.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await onSend({ email: email.trim(), message: trimmed, ...(website ? { website } : {}) });
      setMessage(''); setTried(false);
      // With a chat the conversation takes over; without one (no key) the thank-you screen stays.
      if (!result?.chat) setSentTo(email.trim());
    } catch {
      setError(labels.supportError);
    } finally { setBusy(false); }
  }

  const hero = <header className="thanks-hero support-hero">
    <div className="purchase-container support-hero-inner">
      <span className="support-hero-icon" aria-hidden="true"><LifeBuoy /></span>
      <h1>{labels.supportPageTitle}</h1>
      {labels.supportPageText && <p>{labels.supportPageText}</p>}
      <p><strong>{policy.lifetimeGuarantee}</strong> · {policy.refundHelp}</p>
    </div>
  </header>;

  return <PurchaseLanding presentation={data.presentation} storeName={data.storeName} hero={hero} className="is-paid is-support">
    <div className="thanks-body"><div className="purchase-container">
      <section className="thanks-card support-card">
        {thread === undefined ? <PageSkeleton label={labels.supportPageTitle} />
        : thread ? <SupportChat thread={thread} language={data.presentation.language} storeName={data.presentation.brandName || data.storeName} link={link} firstNew={firstNew} onReply={onReply} onNewChat={() => { setSentTo(''); onNewChat(); }} />
        : sentTo ? <div className="support-sent" role="status" aria-live="polite">
          <span className="support-sent-check" aria-hidden="true"><Check /></span>
          <h2>{labels.supportSentTitle}</h2>
          <p>{fixed.acknowledgement}</p>
          <Link className="purchase-open is-secondary" to=".."><ArrowLeft aria-hidden="true" />{labels.supportBack}</Link>
        </div> : <form className="support-form" onSubmit={onSubmit} noValidate>
          <label className="support-field" htmlFor={`${ids}-email`}>
            <span>{labels.supportEmail}</span>
            <span className="support-input"><Mail aria-hidden="true" />
              <input ref={emailField} id={`${ids}-email`} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? `${ids}-email-error` : undefined} type="email" inputMode="email" autoComplete="email" required maxLength={EMAIL_MAX} value={email} onChange={event => { typedEmail.current = true; setEmail(event.target.value); }} placeholder={fixed.emailPlaceholder} />
            </span>
            {emailError && <small id={`${ids}-email-error`} className="support-field-error">{emailError}</small>}
          </label>
          <label className="support-field" htmlFor={`${ids}-message`}>
            <span>{labels.supportMessage}</span>
            <textarea ref={messageField} id={`${ids}-message`} required rows={6} minLength={MESSAGE_MIN} maxLength={MESSAGE_MAX} value={message} onChange={event => setMessage(event.target.value)} placeholder={labels.supportPlaceholder}
              aria-invalid={Boolean(messageError)} aria-describedby={`${ids}-hint ${ids}-count`} />
            {/* The minimum is visible before sending; after a try it turns into the error, counting down live. */}
            <span className="support-field-foot">
              {messageError ? <small id={`${ids}-hint`} className="support-field-error">{messageError}</small>
                : <small id={`${ids}-hint`} className={`support-hint${trimmed.length >= MESSAGE_MIN ? ' is-met' : ''}`}>{trimmed.length >= MESSAGE_MIN && <Check aria-hidden="true" />}{purchaseText(fixed, 'messageMin', { minimo: MESSAGE_MIN })}</small>}
              <small id={`${ids}-count`} className="support-count">{trimmed.length} / {MESSAGE_MAX}</small>
            </span>
          </label>
          {/* Hidden from people; bots that fill it are ignored by the server. */}
          <input className="support-trap" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={event => setWebsite(event.target.value)} />
          {error && <p className="support-error" role="alert">{error}</p>}
          <button type="submit" className="purchase-open support-submit" disabled={busy} aria-busy={busy}>
            {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
            {busy ? labels.supportSending : labels.supportSend}
          </button>
        </form>}
      </section>
    </div></div>
  </PurchaseLanding>;
}

// Messages of the same author a few minutes apart read as one block, like in messaging apps.
const GROUP_MS = 5 * 60_000;
const dayKey = at => new Date(at).toDateString();

// "Today", "Yesterday" or the date, in the store's language.
function dayLabel(at, locale) {
  const days = Math.round((new Date(dayKey(Date.now())) - new Date(dayKey(at))) / 86_400_000);
  if (days === 0 || days === 1) {
    const text = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(at);
}

// How to come back to the conversation without the email: this browser keeps it, and its
// private link opens it anywhere. A phone shares the link (to one's own chat, to the notes);
// elsewhere it is copied, and where neither works it is shown to copy by hand.
function KeepChat({ copy, link, title }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState(''), 4000);
    return () => clearTimeout(timer);
  }, [state]);

  async function save() {
    if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) {
      try { await navigator.share({ title, url: link }); return; }
      catch (error) { if (error?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(link); setState('copied'); }
    catch { setState('shown'); }
  }
  const copied = state === 'copied';
  // Selected to copy, and showing where the link starts: the store's address, not the key.
  const showStart = event => { event.target.select(); event.target.scrollLeft = 0; };

  return <aside className="support-keep">
    <span className="support-keep-icon" aria-hidden="true"><Bookmark /></span>
    <div className="support-keep-text">
      <strong>{copy.keepTitle}</strong>
      <p>{copy.keepText}</p>
    </div>
    <button type="button" className={`support-keep-save${copied ? ' is-copied' : ''}`} onClick={save}>
      {copied ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}{copied ? copy.linkCopied : copy.saveLink}
    </button>
    {state === 'shown' && <input className="support-keep-link" readOnly value={link} aria-label={copy.saveLink} autoFocus onFocus={showStart} />}
    <small className="support-keep-private">{copy.linkPrivate}</small>
    <span className="sr-only" role="status">{copied ? copy.linkCopied : ''}</span>
  </aside>;
}

// The conversation: the buyer's messages on the right, the store's on the left, live.
export function SupportChat({ thread, language, storeName, link = '', firstNew, onReply, onNewChat }) {
  const copy = supportChatCopy(language);
  const locale = storeLocale(language);
  const id = useId();
  const scroller = useRef(null);
  const field = useRef(null);
  const [text, setText] = useState('');
  // The message on its way, shown faded until the server has it.
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  // With a keyboard Enter sends; on touch screens Enter adds a line and the button sends.
  const [keyboard] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: fine)').matches));
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  const last = thread.messages.at(-1);
  const closed = thread.status === 'closed';

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [thread.messages.length, pending]);
  // The field grows with the text up to a few lines.
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    // scrollHeight leaves out the border; without it the field shows a needless scrollbar.
    const full = element.scrollHeight + element.offsetHeight - element.clientHeight;
    element.style.height = `${Math.min(full, 168)}px`;
    element.style.overflowY = full > 168 ? 'auto' : 'hidden';
  }, [text]);

  async function submit(event) {
    event?.preventDefault();
    const value = text.trim();
    if (pending || !value) return;
    setPending(value); setText(''); setError('');
    try { await onReply(value); }
    catch { setError(copy.error); setText(value); }
    finally { setPending(''); field.current?.focus(); }
  }
  const onKeyDown = event => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    if ((keyboard && !event.shiftKey) || event.metaKey || event.ctrlKey) submit(event);
  };

  const items = [];
  thread.messages.forEach((message, index) => {
    const previous = thread.messages[index - 1];
    if (!previous || dayKey(previous.at) !== dayKey(message.at)) items.push(<li key={`day-${message.id}`} className="support-chat-day"><span>{dayLabel(message.at, locale)}</span></li>);
    const isNew = message.id === firstNew;
    if (isNew) items.push(<li key="new" className="support-chat-day is-new"><span>{copy.newReply}</span></li>);
    const continued = !isNew && !(index === 1 && thread.acknowledged) && previous && previous.from === message.from && dayKey(previous.at) === dayKey(message.at) && message.at - previous.at < GROUP_MS;
    items.push(<li key={message.id} className={`support-bubble is-${message.from}${continued ? ' is-continued' : ''}`}>
      {!continued && <span className="support-bubble-author">{message.from === 'buyer' ? copy.you : storeName}</span>}
      <p>{message.text}</p>
      <time dateTime={new Date(message.at).toISOString()}>{time.format(message.at)}</time>
    </li>);
    if (!index && thread.acknowledged) items.push(<li key="ack" className="support-bubble is-store">
      <span className="support-bubble-author">{storeName}</span>
      <p>{copy.acknowledgement}</p>
    </li>);
  });

  return <div className="support-chat">
    <header className="support-chat-head">
      <span className="support-chat-avatar" aria-hidden="true">{(storeName || '?').trim().charAt(0).toUpperCase()}</span>
      <div className="support-chat-who">
        <strong>{storeName}</strong>
        <span>{purchaseText(copy, 'note', { email: thread.email })}</span>
      </div>
      <span className={`support-chat-pill${closed ? ' is-closed' : ''}`}>{closed ? copy.statusClosed : copy.statusOpen}</span>
    </header>

    {link && <KeepChat copy={copy} link={link} title={purchaseText(copy, 'label', { tienda: storeName })} />}

    <div ref={scroller} className="support-chat-scroll">
      <ol className="support-chat-list" aria-label={purchaseText(copy, 'label', { tienda: storeName })} aria-live="polite">
        {items}
        {pending && <li className="support-bubble is-buyer is-pending" aria-busy="true">
          <p>{pending}</p>
          <span className="support-bubble-sending"><LoaderCircle className="animate-spin" aria-hidden="true" />{copy.sending}</span>
        </li>}
      </ol>
      {!pending && (closed
        ? <p className="support-chat-status" role="status">{copy.closed}</p>
        : last?.from === 'buyer' && (!thread.acknowledged || thread.messages.length > 1) && <p className="support-chat-status" role="status"><Check aria-hidden="true" />{copy.waiting}</p>)}
    </div>

    <form className="support-chat-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor={id}>{copy.placeholder}</label>
      <textarea ref={field} id={id} rows={1} maxLength={MESSAGE_MAX} value={text} onChange={event => setText(event.target.value)} onKeyDown={onKeyDown}
        placeholder={copy.placeholder} aria-describedby={keyboard ? `${id}-hint` : undefined} />
      <button type="submit" className="support-chat-send" disabled={Boolean(pending) || !text.trim()} aria-label={pending ? copy.sending : copy.send}>
        {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
      </button>
    </form>
    {error && <p className="support-error" role="alert">{error}</p>}
    <div className="support-chat-foot">
      {keyboard && <small id={`${id}-hint`}>{copy.hint}</small>}
      <button type="button" className="support-chat-new" onClick={onNewChat}><MessageSquarePlus aria-hidden="true" />{copy.newChat}</button>
    </div>
  </div>;
}
