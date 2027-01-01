import { LegalLinks } from './CheckoutFooter.jsx';
import { postLabels, purchaseText, spamNotice, supportChatCopy } from '../../shared/purchase-copy.js';
import { Link } from 'react-router-dom';
import { PageSkeleton } from '@/components/Field.jsx';
import { usePreviewSection } from './PreviewEditing.jsx';
import './purchase-pages.css';
import './thank-you.css';
import './post-purchase.css';
import { useState } from 'react';
import { ArrowDown, ArrowRight, BookOpen, LifeBuoy, Check, MessageCircle, Download, ExternalLink, Gift, Globe, LoaderCircle, MailWarning, PlusCircle, Receipt, Smartphone, Star } from 'lucide-react';
import { groupDeliveries } from '../../shared/delivery-groups.js';
import { installSteps, mainIsApp } from '../../shared/app-install.js';
import { detectPlatform } from './device-type.js';
import { downloadFile, isDownloadable } from '../../shared/download.js';
import { presentationColors, purchaseTheme } from '../../shared/purchase-theme.js';
import { paidTotal, buyerAmount as money } from '../../shared/currencies.js';

// Thank-you page shell: the checkout's palette, masthead and footer.
export function PurchaseLanding({ presentation = {}, storeName = '', eyebrow, title, subtitle, busy = false, preview = false, className = '', hero = null, children }) {
  const edit = usePreviewSection();
  const labels = postLabels(presentation);
  return <div className={`purchase-pages purchase-landing ${className}`.trim()} style={purchaseTheme(presentationColors(presentation))}>
    <main>
      {hero ?? <header className="purchase-masthead">
        <div className="purchase-container purchase-slim">
          <div className="purchase-hero-heading">
            {eyebrow && <span className="purchase-eyebrow">{eyebrow}</span>}
            <h1>{busy && <LoaderCircle className="purchase-spinner animate-spin" aria-hidden="true" />}{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
        </div>
      </header>}
      {children}
    </main>
    <footer {...edit('checkoutLegal')} className="purchase-footer"><div className="purchase-container purchase-slim">
      <p>© {new Date().getFullYear()} {presentation.brandName || storeName}. {labels.rights}</p>
      {(presentation.termsUrl || presentation.privacyUrl || presentation.refundUrl) && <nav aria-label={labels.legal}>
        <LegalLinks presentation={presentation} preview={preview} />
      </nav>}
    </div></footer>
  </div>;
}

export function PurchaseSection({ soft = false, label, children }) {
  return <section className={`purchase-section ${soft ? 'purchase-soft' : ''}`} aria-label={label}><div className="purchase-container purchase-slim">{children}</div></section>;
}

// Download of one file: busy while it is fetched, so a second click does not start another.
function DownloadButton({ link, labels, className = 'purchase-open' }) {
  const [busy, setBusy] = useState(false);
  async function onClick() {
    if (busy) return;
    setBusy(true);
    try { await downloadFile(link.url, link.title || link.productName); } finally { setBusy(false); }
  }
  return <button type="button" className={className} onClick={onClick} disabled={busy} aria-busy={busy}>
    {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}
    {busy ? labels.downloading : labels.download}<span className="sr-only"> {link.productName}: {link.title}</span>
  </button>;
}

const GROUP_LOOK = {
  main: { Icon: Star, label: 'groupMain' },
  bonus: { Icon: Gift, label: 'groupBonus' },
  extras: { Icon: PlusCircle, label: 'groupExtras' },
};

// Product cover when there is one, the group icon otherwise.
function DeliveryThumb({ link, group, web }) {
  const [failed, setFailed] = useState(false);
  const Icon = web ? Globe : group === 'bonus' ? Gift : group === 'extras' ? PlusCircle : BookOpen;
  if (link.coverUrl && !failed) return <span className="thanks-thumb is-cover" aria-hidden="true"><img src={link.coverUrl} alt="" onError={() => setFailed(true)} /></span>;
  return <span className="thanks-thumb" aria-hidden="true"><Icon /></span>;
}

// The link to an access is the paid product itself: masked, a recording keeps neither its
// address nor its text.
const UNRECORDED = { 'data-clarity-mask': 'true' };

// «Open» always, and «Download» first when the deliverable is a file.
// Files: «Download» and «Open». Pages (apps, external links): one «Visit site» button.
function DeliveryActions({ link, preview, labels, downloadable }) {
  const secondary = downloadable ? ' is-secondary' : '';
  const openLabel = downloadable ? labels.open : labels.openSite;
  if (preview) return <div className="purchase-actions">
    {downloadable && <span className="purchase-open is-disabled" aria-disabled="true"><Download aria-hidden="true" />{labels.download}</span>}
    <span className={`purchase-open is-disabled${secondary}`} aria-disabled="true">{openLabel}<ExternalLink aria-hidden="true" /></span>
  </div>;
  return <div className="purchase-actions">
    {downloadable && <DownloadButton link={link} labels={labels} />}
    <a className={`purchase-open${secondary}`} href={link.url} target="_blank" rel="noreferrer" {...UNRECORDED}>{openLabel}<span className="sr-only"> {link.productName}: {link.title}</span><ExternalLink aria-hidden="true" /></a>
  </div>;
}

function DeliveryItem({ link, group, preview, labels, order }) {
  const downloadable = preview ? link.kind !== 'link' : isDownloadable(link);
  return <li className={`thanks-row is-${group}${downloadable ? '' : ' is-web'}`} style={{ '--i': order }}>
    <DeliveryThumb link={link} group={group} web={!downloadable} />
    <div className="thanks-row-text">
      <strong>{link.productName}{group === 'bonus' && labels.free && <span className="purchase-free">{labels.free}</span>}{!downloadable && labels.webBadge && <span className="purchase-web"><Globe aria-hidden="true" />{labels.webBadge}</span>}</strong>
      {link.title && link.title !== link.productName && <p>{link.title}</p>}
    </div>
    <DeliveryActions link={link} preview={preview} labels={labels} downloadable={downloadable} />
  </li>;
}

// How to put the app on the phone's home screen, under the main product of a paid purchase:
// the steps of the buyer's own phone, or of both on a computer.
function InstallGuide({ labels }) {
  return <aside className="install-guide" aria-labelledby="install-guide-title">
    <span className="install-guide-icon" aria-hidden="true"><Smartphone /></span>
    <div>
      <h3 id="install-guide-title">{labels.installTitle}</h3>
      <p>{labels.installText}</p>
      <ul>{installSteps(labels, detectPlatform().operatingSystem).map((step, index) => <li key={index}>{step}</li>)}</ul>
      <p className="install-guide-note">{labels.installNote}</p>
    </div>
  </aside>;
}

// The buyer's library: main product, free bonuses, then added products, as rows of one card.
// In the preview they are examples and cannot be opened. `install` adds the help to install the
// main product when it is an app.
export function DeliveryLinks({ deliveries, preview = false, labels = postLabels(), install = false }) {
  const groups = groupDeliveries(deliveries);
  let order = 0;
  return <section id="accesos" className="thanks-card thanks-library" aria-labelledby="thanks-library-title">
    <header className="thanks-card-head">
      {labels.linksEyebrow && <span className="thanks-kicker">{labels.linksEyebrow}</span>}
      <h2 id="thanks-library-title">{labels.linksTitle}</h2>
      {labels.linksSubtitle && <p>{labels.linksSubtitle}</p>}
    </header>
    {groups.length === 0
      ? <p className="purchase-notice">{labels.emptyLinks}</p>
      : groups.map(({ key, links }) => {
        const look = GROUP_LOOK[key];
        const title = look && labels[look.label];
        const group = key === 'all' ? 'main' : key;
        return <section key={key} className={`thanks-group is-${key}`} aria-label={title || labels.linksTitle} style={{ '--i': order }}>
          {title && <h3 className="thanks-group-title"><span><look.Icon aria-hidden="true" /></span>{title}<small>{links.length}</small></h3>}
          <ul className="thanks-rows">{links.map((link, index) => <DeliveryItem key={index} link={link} group={group} preview={preview} labels={labels} order={order++} />)}</ul>
          {key === 'main' && install && mainIsApp(links) && <InstallGuide labels={labels} />}
        </section>;
      })}
  </section>;
}

// The main product as a 3D book: its cover, or a designed cover with its name.
// `target` marks it as the place where the celebration's book lands.
export function ProductBook({ name = '', coverUrl = '', target = false, web = false }) {
  const [failed, setFailed] = useState(false);
  return <div className="thanks-book" aria-hidden="true" {...(target ? { 'data-celebration-target': 'book' } : {})}>
    <div className="thanks-book-body">
      {coverUrl && !failed
        ? <img src={coverUrl} alt="" onError={() => setFailed(true)} />
        : <span className="thanks-book-cover">{web ? <Globe /> : <BookOpen />}<strong>{name}</strong><i /></span>}
      <span className="thanks-book-shine" />
    </div>
    <span className="thanks-book-seal"><Check /></span>
    <span className="thanks-book-shadow" />
  </div>;
}

// Hero of the paid page: confirmation, the main product's first action and its book.
function ThanksHero({ eyebrow, title, subtitle, main, preview, labels }) {
  return <header className="thanks-hero">
    <div className="purchase-container thanks-hero-inner">
      <div className="thanks-hero-copy">
        <span className="thanks-hero-badge"><span className="thanks-hero-check"><Check aria-hidden="true" /></span>{eyebrow}</span>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        <div className="thanks-hero-actions">
          {main && !preview && isDownloadable(main) && <DownloadButton link={main} labels={labels} className="thanks-hero-primary" />}
          {main && !preview && !isDownloadable(main) && <a className="thanks-hero-primary" href={main.url} target="_blank" rel="noreferrer" {...UNRECORDED}>{labels.openSite}<span className="sr-only"> {main.productName}</span><ExternalLink aria-hidden="true" /></a>}
          {main && preview && (main.kind === 'link'
            ? <span className="thanks-hero-primary is-disabled" aria-disabled="true">{labels.openSite}<ExternalLink aria-hidden="true" /></span>
            : <span className="thanks-hero-primary is-disabled" aria-disabled="true"><Download aria-hidden="true" />{labels.download}</span>)}
          <a className="thanks-hero-secondary" href="#accesos" onClick={event => { event.preventDefault(); event.currentTarget.ownerDocument.getElementById('accesos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{labels.seeLinks}<ArrowDown aria-hidden="true" /></a>
        </div>
      </div>
      {main && <div className="thanks-hero-art"><span className="thanks-hero-halo" /><ProductBook name={main.productName} coverUrl={main.coverUrl} target web={preview ? main.kind === 'link' : !isDownloadable(main)} /></div>}
    </div>
  </header>;
}

// Top of the page while there is an offer to show: the payment is confirmed and the accesses are
// one tap away, in as little height as possible. The celebration's book lands on the cover.
function ThanksStrip({ title, subtitle, main, labels }) {
  return <header className="thanks-strip"><div className="purchase-container thanks-strip-inner">
    <span className="thanks-strip-cover" data-celebration-target="cover">{main ? <DeliveryThumb link={main} group="main" /> : <span className="thanks-thumb" aria-hidden="true"><Check /></span>}<i aria-hidden="true"><Check /></i></span>
    <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
    <a className="thanks-hero-secondary" href="#accesos" onClick={event => { event.preventDefault(); event.currentTarget.ownerDocument.getElementById('accesos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{labels.seeLinks}<ArrowDown aria-hidden="true" /></a>
  </div></header>;
}

const ROLE_ORDER = { main: 0, bonus: 1, upsell: 2, post_purchase: 3 };

// Ticket-like receipt: every item of the order, bonuses as «Free», and the total paid, with the
// code of its currency. The order is in the currency the buyer paid in.
export function OrderSummary({ order, labels }) {
  if (!order?.items?.length || !order.currency) return null;
  const items = [...order.items].sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9));
  return <aside className="thanks-card thanks-receipt" aria-labelledby="thanks-receipt-title">
    <h2 id="thanks-receipt-title"><Receipt aria-hidden="true" />{labels.summaryTitle}</h2>
    <ul>{items.map((item, index) => <li key={index}>
      <span>{item.name}</span>
      {item.price ? <strong>{money(item.price, order.currency)}</strong> : <strong className="is-free">{labels.free}</strong>}
    </li>)}</ul>
    <p className="thanks-receipt-total"><span>{labels.summaryTotal}</span><strong>{paidTotal(order)}</strong></p>
  </aside>;
}

// Under the library, and under the notice while the payment is still being confirmed:
// where to write if something is missing, the same /soporte page the
// purchase email links to. With a conversation already open in this browser (`chat`, from
// useStoredChat) it leads back to it and says whether the store answered.
function SupportBand({ labels, preview, chat, language, storeName }) {
  const copy = supportChatCopy(language);
  const Icon = chat ? MessageCircle : LifeBuoy;
  const title = chat ? copy.bandTitle : labels.supportTitle;
  const text = chat ? (chat.replied ? purchaseText(copy, 'bandReplied', { tienda: storeName }) : copy.bandWaiting) : labels.supportText;
  return <aside className={`thanks-card support-band${chat?.replied ? ' has-reply' : ''}`}>
    <span className="support-band-icon" aria-hidden="true"><Icon />{chat?.replied && <i className="support-band-dot" />}</span>
    <div><h2>{title}</h2>{text && <p>{text}</p>}</div>
    <Link className={`purchase-open${chat?.replied ? '' : ' is-secondary'}`} to="../soporte" onClick={event => { if (preview) event.preventDefault(); }}>{chat ? copy.openChat : labels.supportLink}<ArrowRight aria-hidden="true" /></Link>
  </aside>;
}

// Always under the contact band: purchase emails often land in spam or promotions.
// Fixed text in the store's language; **…** parts are bold.
function SpamNotice({ language, sender }) {
  if (!sender) return null;
  const parts = spamNotice(language, sender).split('**');
  return <p className="spam-notice" role="note">
    <MailWarning aria-hidden="true" />
    <span>{parts.map((part, index) => index % 2 ? <strong key={index}>{part}</strong> : part)}</span>
  </p>;
}

// `entrance` adds the page's entrance classes after the celebration (see ThankYou). With `offer`,
// the post-purchase offer is the page and the purchase moves to its sidebar.
export function PurchaseResult({ status = 'paid', presentation = {}, storeName, deliveries = [], order = null, emailed = true, preview = false, entrance = '', supportChat = null, offer = null, children }) {
  const copy = postLabels(presentation);
  const spam = <SpamNotice language={presentation.language} sender={presentation.sender} />;
  if ((status === 'refunded' || status === 'lost') && deliveries.length) {
    return <PurchaseLanding preview={preview} presentation={presentation} storeName={storeName}
      title={status === 'refunded' ? copy.refundedTitle : copy.linksTitle}>
      <PurchaseSection>
        <DeliveryLinks deliveries={deliveries} preview={preview} labels={copy} />
        <SupportBand labels={copy} preview={preview} chat={supportChat} language={presentation.language} storeName={presentation.brandName || storeName} />
      </PurchaseSection>
    </PurchaseLanding>;
  }
  if (status !== 'paid') {
    const titles = { loading: 'loadingTitle', missing: 'missingTitle', pending: 'pendingTitle', needs_review: 'reviewTitle', refunded: 'refundedTitle', failed: 'failedTitle', expired: 'failedTitle' };
    const messages = { loading: 'loadingTitle', missing: 'missingText', pending: 'pendingText', needs_review: 'reviewText', refunded: 'refundedText', failed: 'failedText', expired: 'expiredText' };
    return <PurchaseLanding preview={preview} presentation={presentation} storeName={storeName} title={copy[titles[status] ?? 'failedTitle']} busy={status === 'loading' || status === 'pending'}>
      <PurchaseSection><div className="purchase-notice">{status === 'loading' ? <PageSkeleton label={copy.loadingTitle} /> : <p role="status">{copy[messages[status] ?? 'expiredText']}</p>}
        {['failed', 'expired'].includes(status) && <Link onClick={event => { if (preview) event.preventDefault(); }} className="purchase-open purchase-notice-action" to="..">{copy.back}<ArrowRight aria-hidden="true" /></Link>}
      </div>
        {/* While the payment is confirmed the buyer has no accesses yet: same help as once it is paid. */}
        {status === 'pending' && <SupportBand labels={copy} preview={preview} chat={supportChat} language={presentation.language} storeName={presentation.brandName || storeName} />}
        {status === 'pending' && spam}</PurchaseSection>
    </PurchaseLanding>;
  }
  const main = groupDeliveries(deliveries)[0]?.links[0] ?? null;
  const support = <SupportBand labels={copy} preview={preview} chat={supportChat} language={presentation.language} storeName={presentation.brandName || storeName} />;
  if (offer) return <PurchaseLanding preview={preview} presentation={presentation} storeName={storeName} className={`is-paid has-offer offer-page ${entrance}`}
    hero={<ThanksStrip title={copy.paidTitle} subtitle={emailed ? copy.emailedText : copy.savedText} main={main} labels={copy} />}>
    <div className="purchase-container offer-layout">
      <div className="offer-layout-main">{offer}</div>
      <div className="offer-layout-side">
        <DeliveryLinks deliveries={deliveries} preview={preview} labels={copy} install />
        <OrderSummary order={order} labels={copy} />
        {support}{emailed && spam}
      </div>
    </div>
    {children}
  </PurchaseLanding>;
  const hero = <ThanksHero eyebrow={copy.paidEyebrow} title={copy.paidTitle} subtitle={emailed ? copy.emailedText : copy.savedText} main={main} preview={preview} labels={copy} />;
  return <PurchaseLanding preview={preview} presentation={presentation} storeName={storeName} hero={hero} className={`is-paid ${entrance}`}>
    <div className="thanks-body"><div className="purchase-container">
      <div className={`thanks-grid${order?.items?.length ? '' : ' is-single'}`}>
        <DeliveryLinks deliveries={deliveries} preview={preview} labels={copy} install />
        <OrderSummary order={order} labels={copy} />
      </div>
      {support}{emailed && spam}
    </div></div>
    {children}
  </PurchaseLanding>;
}
