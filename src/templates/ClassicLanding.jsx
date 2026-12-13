import { usePreviewSection } from './PreviewEditing.jsx';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/inter';
import './classic-landing.css';
import './classic.css';
import { classicTheme, plainText } from '../../shared/classic-design.js';
export { readableOn } from '../../shared/classic-design.js';
import { videoSource } from '../../shared/post-purchase.js';
import { formatLandingText, localizedDefault, viewLanguage } from '../../shared/landing-copy.js';
import { storeLocale } from '../../shared/languages.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';
import { defaultTexts } from '../../shared/locales/index.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleCheck, Gift, ImageOff, ImageUp, LockKeyhole, PiggyBank, Plus, ShieldCheck, ShoppingBag, Smartphone, Sparkles, Volume2, X, ShoppingCart, Mail, Target, TrendingUp, Dumbbell, Brain, Settings, Clock, Heart, LayoutGrid, Star, Wallet, Zap } from 'lucide-react';
import { storefrontMoney as formatMoney } from '@/lib/storefront-money.js';
import { useSimulatedCheckoutSignals } from '@/storefront/CheckoutSignals.jsx';
import DemoPurchaseToasts from '@/storefront/DemoPurchaseToasts.jsx';
import { checkoutTotals, normalizeContent, offerTotals, productDiscount } from './content.js';

// Used by the post-purchase page, which keeps its own icon list.
export const FEATURE_ICONS = { check: Check, book: BookOpen, target: Target, growth: TrendingUp, strength: Dumbbell, brain: Brain, settings: Settings, cart: ShoppingCart, mail: Mail, sparkles: Sparkles, clock: Clock, wallet: Wallet, grid: LayoutGrid, heart: Heart, star: Star, bolt: Zap, gift: Gift, shield: ShieldCheck };

export function Cover({ src, name, alt = name }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (src && !failed) return <img src={src} alt={alt} className="sales-cover" onError={() => setFailed(true)} />;
  return <div className="sales-cover sales-cover-fallback"><span className="sales-cover-emoji" aria-hidden="true">📖</span><strong>{name}</strong><span /></div>;
}

export function Heading({ section, eyebrow = section.eyebrow }) {
  return <div className="sales-heading">{eyebrow && <span className="sales-eyebrow">{eyebrow}</span>}{section.title && <h2>{section.title}</h2>}{section.subtitle && <p>{section.subtitle}</p>}</div>;
}

// "**texto**" is bold and "*texto*" takes the accent; anything else stays plain text.
export function rich(text) {
  return String(text || '').split(/(\*\*[^*]+\*\*|\*[^*]+\*)/).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <em key={i}>{part.slice(1, -1)}</em>;
  });
}
const paragraphs = text => String(text || '').split(/\n+/).map(line => line.trim()).filter(Boolean);

// An image the seller uploaded; a book placeholder stands in when there is none or it fails.
function Picture({ src, alt, name, className = '', priority = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  // Photos at the top of the page load right away; the rest wait until they are near the viewport.
  if (src && !failed) return <img className={className} src={src} alt={alt} loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : undefined} decoding="async" onError={() => setFailed(true)} />;
  return <div className={`cl-placeholder ${className}`} role="img" aria-label={alt}>{src ? <ImageOff aria-hidden="true" /> : <BookOpen aria-hidden="true" />}{name && <strong>{name}</strong>}</div>;
}

// Stand-in for a photo the seller has not uploaded yet, with the proportions the real one
// should have. Only the editor previews show it; the published page never does.
function PhotoSlot({ title, hint, ratio, className = '' }) {
  return <div className={`cl-slot ${className}`} style={{ aspectRatio: ratio }} role="img" aria-label={`Espacio para: ${title}`}>
    <div><span aria-hidden="true"><ImageUp /></span><strong>{title}</strong><small>{hint}</small></div>
  </div>;
}

function Head({ section, tone = '', icon: Icon, align = '' }) {
  return <div className={`cl-head ${align}`}>
    {section.eyebrow && <span className={`cl-pill ${tone}`}>{Icon && <Icon aria-hidden="true" />}{section.eyebrow}</span>}
    {section.title && <h2>{rich(section.title)}</h2>}
    {section.subtitle && <p>{rich(section.subtitle)}</p>}
  </div>;
}

function Price({ main, money, labels, tone = '' }) {
  const discounted = main.compareAtPrice > main.price;
  return <div className={`cl-price ${tone}`}>
    {discounted && <del>{money(main.compareAtPrice)}</del>}
    <strong>{money(main.price)}</strong>
    {discounted && <span className="cl-save">{formatLandingText(labels.savings, { importe: money(main.compareAtPrice - main.price) })}</span>}
  </div>;
}

// Bonus covers as a coverflow: the centre card is the selected one.
function BonusFlow({ bonuses, labels, ui }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = bonuses.length;
  const current = Math.min(index, count - 1);
  useEffect(() => {
    if (paused || count < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setIndex(value => (value + 1) % count), 3600);
    return () => clearInterval(timer);
  }, [paused, count]);
  const move = delta => setIndex((current + delta + count) % count);
  // Shortest way round, so the last cover sits to the left of the first.
  const distance = i => {
    const d = i - current;
    return count > 2 && Math.abs(d) > count / 2 ? d - Math.sign(d) * count : d;
  };
  const bonus = bonuses[current];
  return <div className="cl-flow" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
    onKeyDown={event => { if (event.key === 'ArrowLeft') move(-1); if (event.key === 'ArrowRight') move(1); }}>
    <div className="cl-flow-stage">{bonuses.map((item, i) => {
      const d = distance(i);
      return <button key={item.productId} type="button" className={`cl-flow-card ${d === 0 ? 'is-active' : ''}`} style={{ '--d': d, '--abs': Math.abs(d) }}
        hidden={Math.abs(d) > 3} tabIndex={d === 0 ? 0 : -1} aria-label={formatLandingText(ui.viewBonusNamed, { numero: i + 1, nombre: item.name })} aria-current={d === 0} onClick={() => setIndex(i)}>
        <Picture src={item.coverUrl} alt="" name={item.name} />
        <span>{item.name}</span>
      </button>;
    })}</div>
    <div className="cl-flow-info" aria-live={paused ? 'polite' : 'off'}>
      <p><span>{String(current + 1).padStart(2, '0')}</span><strong>{labels.free}</strong></p>
      <h3>{bonus.name}</h3>
      {bonus.description && <p>{bonus.description}</p>}
    </div>
    {count > 1 && <div className="cl-flow-nav">
      <button type="button" aria-label={ui.previousBonus} onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></button>
      <div>{bonuses.map((item, i) => <button key={item.productId} type="button" aria-label={formatLandingText(ui.viewBonus, { numero: i + 1 })} aria-current={i === current} onClick={() => setIndex(i)} />)}</div>
      <button type="button" aria-label={ui.nextBonus} onClick={() => move(1)}><ChevronRight aria-hidden="true" /></button>
    </div>}
  </div>;
}

// Kit and showcase videos start on their own, muted; one tap turns the sound on and shows the
// controls (YouTube/Vimeo use their own player to turn it on).
const SECTION_AUTOPLAY = { autoPlay: true, muted: true };

// Uploaded videos are served from Convex storage and every byte counts as data egress. An
// autoplaying video downloads as soon as it mounts, even for visitors who never scroll to it,
// so its source is attached only once the section comes near the viewport.
function useNearViewport(ref) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true);
    }, { rootMargin: '300px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, near]);
  return near;
}

function SectionVideo({ source, section, labels, label, className = '' }) {
  const [sound, setSound] = useState(false);
  const video = useRef(null);
  const near = useNearViewport(video);
  const name = section.imageAlt || label;
  if (source.kind === 'embed') return <div className={`cl-kit-media ${className}`}><iframe src={source.src} title={name} loading="lazy" allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowFullScreen /></div>;
  return <div className={`cl-kit-media ${className}`}>
    <video ref={video} src={near ? source.src : undefined} preload={near ? 'auto' : 'none'} poster={section.imageUrl || undefined} autoPlay muted loop playsInline controls={sound} aria-label={name} />
    {!sound && <button type="button" onClick={() => { video.current.muted = false; video.current.currentTime = 0; video.current.play(); setSound(true); }}><Volume2 aria-hidden="true" />{labels.listen}</button>}
  </div>;
}

function KitMedia({ section, preview, labels, ui }) {
  const source = section.videoUrl ? videoSource(section.videoUrl, SECTION_AUTOPLAY) : null;
  if (source) return <SectionVideo source={source} section={section} labels={labels} label={ui.kitVideo} />;
  if (!section.imageUrl) return preview ? <PhotoSlot className="cl-kit-slot" ratio="4 / 3" title="Foto o video del kit" hint="Opcional · horizontal, 880 × 660 px" /> : null;
  return <div className="cl-kit-media"><Picture src={section.imageUrl} alt={section.imageAlt || section.title} /></div>;
}

// Name, stars, opinion and the verified seal, which follows the store's language.
function Testimonial({ item, labels, language, ui }) {
  if (item.imageUrl && !item.quote) return <figure className="cl-testi"><img src={item.imageUrl} alt={formatLandingText(ui.testimonialFrom, { nombre: item.name })} loading="lazy" /></figure>;
  return <figure className="cl-testi"><div className="cl-testi-card">
    <figcaption>{item.name}</figcaption>
    <span className="cl-stars" role="img" aria-label={ui.stars}>★★★★★</span>
    <blockquote>{item.quote}</blockquote>
    {item.verified && <span className="cl-verified"><CircleCheck aria-hidden="true" />{localizedDefault(labels.verified, language)}</span>}
  </div></figure>;
}

// Bonuses as cards: a description of one line goes on top; one of several is a list, a bullet per line.
function BonusCards({ bonuses, labels, money }) {
  return <div className="cl-bcards">{bonuses.map((bonus, index) => {
    const lines = paragraphs(bonus.description);
    return <article key={bonus.productId} className="cl-bcard">
    <div className="cl-bcard-top">
      <p>{formatLandingText(labels.bonusNumber, { numero: index + 1 })}</p>
      <h3>{bonus.name}</h3>
      {lines.length === 1 && <span>{lines[0]}</span>}
      {bonus.coverUrl ? <Picture src={bonus.coverUrl} alt="" /> : <Gift aria-hidden="true" />}
    </div>
    {lines.length > 1 && <ul>{lines.slice(0, 6).map((line, i) => <li key={i}><Check aria-hidden="true" />{line}</li>)}</ul>}
    <p className="cl-bcard-foot"><span>{bonus.referenceValue > 0 ? <>{labels.bonusValue} <del>{money(bonus.referenceValue)}</del></> : labels.bonusIncluded}</span><strong>{labels.free}</strong></p>
  </article>;
  })}</div>;
}

function ComboRow({ item, money, checked, locked, extra, onToggle, ui, discountText }) {
  const percent = productDiscount(item.price, item.compareAtPrice);
  return <label className={`cl-combo-row ${checked ? 'is-on' : ''} ${extra ? '' : 'is-main'} ${item.featured ? 'is-featured' : ''}`}>
    <input type="checkbox" checked={checked} disabled={locked} onChange={onToggle} aria-label={locked ? `${item.name}, included in your order` : `Add ${item.name}`} />
    <span className="cl-combo-check" aria-hidden="true"><Check /></span>
    <Picture className="cl-combo-thumb" src={item.coverUrl} alt="" />
    <span className="cl-combo-text"><strong>{item.name}{percent > 0 && <span className="cl-combo-discount" aria-label={formatLandingText(ui.percentOff, { porcentaje: percent })}>{formatLandingText(discountText, { porcentaje: percent })}</span>}</strong>{item.description && <small>{item.description}</small>}</span>
    <span className="cl-combo-price">{item.compareAtPrice > item.price && <del>{money(item.compareAtPrice)}</del>}<b>{extra ? '+' : ''}{money(item.price)}</b></span>
  </label>;
}

export default function ClassicLanding({ view, onCta }) {
  const edit = usePreviewSection();
  const content = normalizeContent(view.content, viewLanguage(view));
  const { offer, store } = view;
  const upsells = offer.upsells ?? [];
  const { hero, promotion, combo, closing, labels } = content;
  // Presentation-only count, stable while the landing is mounted.
  const [simulatedSales] = useState(() => 540 + Math.floor(Math.random() * (6490 - 540 + 1)));
  const preview = !onCta;
  const { shoppers, timeLeft } = useSimulatedCheckoutSignals(view.subdomain, { preview, promotion });
  const countdown = promotion.enabled ? timeLeft : null;
  const hasPromo = countdown !== null && Boolean(promotion.message);
  const [selected, setSelected] = useState([]);
  const [stickyOn, setStickyOn] = useState(false);
  const landingRef = useRef(null);
  const stickyRef = useRef(null);
  const promoRef = useRef(null);
  const comboRef = useRef(null);
  const hasCombo = combo.enabled && upsells.length > 0;
  const hasSticky = closing.stickyEnabled && stickyOn;

  useEffect(() => {
    const measure = () => {
      landingRef.current?.style.setProperty('--classic-sticky-height', `${stickyRef.current?.getBoundingClientRect().height || 0}px`);
      landingRef.current?.style.setProperty('--classic-promo-height', `${promoRef.current?.getBoundingClientRect().height || 0}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (stickyRef.current) observer.observe(stickyRef.current);
    if (promoRef.current) observer.observe(promoRef.current);
    return () => observer.disconnect();
  }, [hasSticky, hasPromo]);
  // The fixed button waits for the order builder; without one it appears after the cover.
  useEffect(() => {
    const frame = landingRef.current?.ownerDocument.defaultView;
    if (!frame || !closing.stickyEnabled) return;
    const update = () => setStickyOn(comboRef.current ? comboRef.current.getBoundingClientRect().top < frame.innerHeight - 80 : frame.scrollY > 640);
    update();
    frame.addEventListener('scroll', update, { passive: true });
    frame.addEventListener('resize', update);
    return () => { frame.removeEventListener('scroll', update); frame.removeEventListener('resize', update); };
  }, [closing.stickyEnabled, hasCombo]);

  const theme = classicTheme(content.style.accentColor, { bar: promotion.barColor, button: content.style.buttonColor, heroButton: hero.ctaColor });
  const language = viewLanguage(view);
  // Names for screen readers and other texts no seller edits, in the store's language.
  const ui = storefrontCopy(language);
  // The discount tag of an extra reads like the checkout's.
  const discountText = defaultTexts('checkout', language).discount;
  const money = value => formatMoney(value, store.currency);
  const totals = offerTotals(offer);
  const chosen = upsells.filter(upsell => selected.includes(upsell.productId));
  const order = checkoutTotals(offer, chosen);
  const guarantee = content.guarantee.enabled && Boolean(content.guarantee.text);
  const guaranteeLabel = content.guarantee.days ? formatLandingText(labels.guarantee, { dias: content.guarantee.days }) : content.guarantee.title;
  const trustText = hero.trustText || [labels.access, labels.payment, guarantee && guaranteeLabel].filter(Boolean).join(' · ');
  // Seals under the hero button: the automatic ones carry their own icon, a custom line a plain check.
  const trustItems = hero.trustText
    ? hero.trustText.split('·').map(part => part.trim()).filter(Boolean).map(part => [CircleCheck, part])
    : [[Zap, labels.access], [LockKeyhole, labels.payment], [ShieldCheck, guarantee && guaranteeLabel]].filter(([, text]) => text);
  const heroChips = hero.chips.filter(chip => chip.value).slice(0, 3);
  const showSpots = countdown !== null && promotion.remainingSpots > 0;
  const pay = onCta ? () => onCta(chosen.map(upsell => upsell.productId)) : undefined;
  // With an order builder every button leads to it; the builder's own button starts the payment.
  const go = hasCombo ? () => comboRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) : pay;
  const cta = (text, extra = '') => <button type="button" className={`cl-btn ${extra}`} onClick={go} disabled={!go}>{text || hero.ctaText || 'Buy now'}</button>;
  const toggle = id => setSelected(selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id]);
  const allSelected = upsells.length > 0 && chosen.length === upsells.length;
  const highlighted = content.comparison.items.find(item => item.highlighted);
  const proof = content.socialProof;
  const number = value => value.toLocaleString(storeLocale(language), { maximumFractionDigits: 1 });
  // A photo section is its photo (or video): the public page waits for it, the editor preview asks for it.
  const photoSection = section => section.enabled && (section.imageUrl || section.videoUrl || (preview && section.title));
  const showcaseVideo = content.showcase.videoUrl ? videoSource(content.showcase.videoUrl, SECTION_AUTOPLAY) : null;
  const photo = (section, slot) => section.imageUrl
    ? <Picture className="cl-figure" src={section.imageUrl} alt={section.imageAlt || section.title} />
    : <PhotoSlot {...slot} />;

  // The same simulated countdown as the offer bar, split into the boxes of a clock.
  const [clockMinutes = '--', clockSeconds = '--'] = (timeLeft ?? '').split(':');
  const mainDiscount = productDiscount(offer.main.price, offer.main.compareAtPrice);
  const dealBadge = content.offerTimer.badge || (mainDiscount > 0 ? formatLandingText(labels.discount, { porcentaje: mainDiscount }) : '');
  const risk = content.riskFree;

  const heroHeading = <>{rich(hero.title || offer.main.name)}{hero.titleAccent && <> <em>{plainText(hero.titleAccent)}</em></>}</>;

  return <div ref={landingRef} className={`cl-landing ${hasSticky ? 'has-sticky' : ''}`} style={theme}>
    {hasPromo && <div ref={promoRef} {...edit('promotion')} className="cl-promo"><strong>{promotion.title || offer.main.name}</strong><span>{promotion.message}{countdown && <> · <time aria-label={formatLandingText(ui.endsIn, { tiempo: countdown })}>{countdown}</time></>}</span></div>}
    {content.activity.notifications && <DemoPurchaseToasts key={view.subdomain} copy={content.activity} region={content.activity.noticeRegion} language={language} />}
    <main>
      <header className="cl-epic"><div className="cl-wrap">
        <div className="cl-epic-copy">
          <div {...edit('hero')}>
            {hero.eyebrow && <span className="cl-epic-pill"><Sparkles aria-hidden="true" /><span>{rich(hero.eyebrow)}</span></span>}
            {hero.title && <p className="cl-epic-brand">{offer.main.name}</p>}
            <h1>{heroHeading}</h1>
            {hero.subtitle && <p className="cl-epic-sub">{rich(hero.subtitle)}</p>}
          </div>
          <div className="cl-epic-buy" {...edit('cover')}>
            {(proof.rating > 0 || hero.ratingText) && <p className="cl-rating">{proof.rating > 0 && <span className="cl-stars" aria-hidden="true">★★★★★</span>}
              <span>{[proof.rating > 0 && number(proof.rating), proof.rating > 0 && proof.customers > 0 && `${number(proof.customers)} ${labels.customers}`, hero.ratingText].filter(Boolean).join(' · ')}</span></p>}
            <Price labels={labels} main={offer.main} money={money} />
            <button type="button" className="cl-btn is-epic" onClick={go} disabled={!go}>{hero.headerCtaText || hero.ctaText || 'Buy now'}<ArrowRight aria-hidden="true" /></button>
            {trustItems.length > 0 && <ul className="cl-seals">{trustItems.map(([Icon, text], i) => <li key={i}><Icon aria-hidden="true" />{text}</li>)}</ul>}
          </div>
        </div>
        <div className={`cl-stage ${hero.secondaryImageUrl ? 'has-back' : ''}`} {...edit('cover')}>
          {hero.secondaryImageUrl && <Picture priority className="cl-stage-back" src={hero.secondaryImageUrl} alt={formatLandingText(ui.contentsOf, { nombre: offer.main.name })} />}
          {preview && !hero.imageUrl && !offer.main.coverUrl
            ? <PhotoSlot className="cl-stage-main" ratio="4 / 5" title="Foto principal" hint="Vertical, 800 × 1000 px (o cuadrada). Sin foto se usa la portada del producto." />
            : <Picture priority className="cl-stage-main" src={hero.imageUrl || offer.main.coverUrl} alt={formatLandingText(ui.coverOf, { nombre: offer.main.name })} name={offer.main.name} />}
          {heroChips.map((chip, i) => <p key={i} className="cl-chip"><b>{chip.value}</b>{chip.label}</p>)}
        </div>
      </div></header>

      {(content.activity.salesCount || content.activity.viewers || showSpots || hero.noteTitle || hero.note || hero.footnote) && <section className="cl-proof" aria-label={offer.main.name} {...edit('cover')}><div className="cl-wrap">
        {(content.activity.salesCount || content.activity.viewers || showSpots) && <div className="cl-proof-row">
          {content.activity.salesCount && <p className="cl-sales"><ShoppingBag aria-hidden="true" />{formatLandingText(content.activity.salesText, { cantidad: simulatedSales })}</p>}
          {content.activity.viewers && <p className="cl-live"><span aria-hidden="true" />{formatLandingText(content.activity.viewersText, { cantidad: shoppers })}</p>}
          {showSpots && <p className="cl-spots"><span aria-hidden="true" />{formatLandingText(promotion.spotsText, { cantidad: promotion.remainingSpots })}</p>}
        </div>}
        {(hero.noteTitle || hero.note) && <p className="cl-note"><Check aria-hidden="true" /><span>{hero.noteTitle && <strong>{hero.noteTitle} </strong>}{rich(hero.note)}</span></p>}
        {hero.footnote && <p className="cl-footnote"><Smartphone aria-hidden="true" />{hero.footnote}</p>}
      </div></section>}

      {content.introduction.enabled && (content.introduction.title || content.introduction.text) && <section {...edit('introduction')} className="cl-section cl-intro"><div className="cl-wrap cl-w-560">
        {content.introduction.title && <h2>{rich(content.introduction.title)}</h2>}
        {paragraphs(content.introduction.text).map((line, i) => <p key={i}>{rich(line)}</p>)}
        {content.introduction.badge && <span className="cl-badge">{content.introduction.badge}</span>}
      </div></section>}

      {photoSection(content.transformation) && <section {...edit('transformation')} className="cl-section"><div className="cl-wrap cl-w-760">
        <Head section={content.transformation} />
        {photo(content.transformation, { ratio: '6 / 5', title: 'Foto del antes y después', hint: 'Horizontal, 1200 × 1000 px. La sección se publica cuando subís la foto.' })}
      </div></section>}

      {content.painPoints.enabled && content.painPoints.items.length > 0 && <section {...edit('painPoints')} className="cl-section is-cream-end"><div className="cl-wrap cl-w-760">
        <Head section={content.painPoints} tone="is-alert" />
        <ul className="cl-pains">{content.painPoints.items.map((item, index) => <li key={index}><span aria-hidden="true"><X /></span><p>{item.title}{item.description && <small>{item.description}</small>}</p></li>)}</ul>
        {content.painPoints.closingText && <p className="cl-pain-closing">{rich(content.painPoints.closingText)}</p>}
        <div className="cl-action">{cta(content.painPoints.ctaText)}</div>
      </div></section>}

      {content.highlights.enabled && content.highlights.items.length > 0 && <section {...edit('highlights')} className="cl-section"><div className="cl-wrap">
        <Head section={content.highlights} />
        <div className="cl-cards">{content.highlights.items.map((item, index) => {
          const Icon = FEATURE_ICONS[item.icon] ?? Check;
          return <article key={index}>
            <span aria-hidden="true"><Icon /></span>
            <h3>{item.title}</h3>
            {item.description && <p>{rich(item.description)}</p>}
            {item.fact && <p className="cl-card-fact"><Check aria-hidden="true" />{item.fact}</p>}
          </article>;
        })}</div>
      </div></section>}

      {content.offerTimer.enabled && <section {...edit('offerTimer')} className="cl-section cl-dark"><div className="cl-wrap cl-w-560">
        <Head section={content.offerTimer} tone="is-gold" />
        <div className="cl-deal">
          {dealBadge && <span className="cl-deal-badge">{dealBadge}</span>}
          {offer.main.compareAtPrice > offer.main.price && <del>{money(offer.main.compareAtPrice)}</del>}
          <strong>{money(offer.main.price)}</strong>
          {content.offerTimer.priceNote && <p className="cl-deal-note">{content.offerTimer.priceNote}</p>}
          <div className="cl-clock" role="timer" aria-live="off" aria-label={timeLeft ? `${promotion.timerLabel} ${timeLeft}` : undefined}>
            {[['00', labels.hours], [clockMinutes, labels.minutes], [clockSeconds, labels.seconds]].map(([value, unit], i) => <div key={i} aria-hidden="true"><b>{value}</b><span>{unit}</span></div>)}
          </div>
          {content.offerTimer.text && <p className="cl-deal-text">{rich(content.offerTimer.text)}</p>}
          {cta(content.offerTimer.ctaText, 'is-big is-wide')}
          {(content.offerTimer.note || trustText) && <p className="cl-trust">{content.offerTimer.note || trustText}</p>}
        </div>
      </div></section>}

      {content.bonuses.enabled && offer.bonuses.length > 0 && <section {...edit('offer')} className="cl-section cl-dark"><div className="cl-wrap">
        <Head section={content.bonuses} tone="is-gold" icon={Gift} />
        {content.bonuses.chips.some(Boolean) && <ul className="cl-chips">{content.bonuses.chips.filter(Boolean).map((chip, i) => <li key={i}>{chip}</li>)}</ul>}
        <BonusFlow labels={labels} ui={ui} bonuses={offer.bonuses} />
        <div className="cl-action">{cta(content.bonuses.ctaText, 'is-big')}{content.bonuses.note && <p className="cl-trust">{content.bonuses.note}</p>}</div>
      </div></section>}

      {content.bonusCards.enabled && offer.bonuses.length > 0 && <section {...edit('bonusCards')} className="cl-section"><div className="cl-wrap">
        <Head section={content.bonusCards} icon={Gift} />
        <BonusCards bonuses={offer.bonuses} labels={labels} money={money} />
        <div className="cl-action">{cta(content.bonusCards.ctaText)}{content.bonusCards.note && <p className="cl-trust">{content.bonusCards.note}</p>}</div>
      </div></section>}

      {content.steps.enabled && content.steps.items.length > 0 && <section {...edit('steps')} className="cl-section is-cream"><div className="cl-wrap cl-w-760">
        <Head section={content.steps} />
        <ol className="cl-steps">{content.steps.items.map((item, index) => <li key={index}><span aria-hidden="true">{index + 1}</span><p><strong>{item.title}</strong>{item.description && <> — {item.description}</>}</p></li>)}</ol>
      </div></section>}

      {content.about.enabled && content.about.text && <section {...edit('about')} className="cl-section is-cream"><div className={`cl-wrap cl-w-820 cl-about ${content.about.imageUrl || preview ? 'has-image' : ''}`}>
        {content.about.imageUrl ? <Picture className="cl-about-photo" src={content.about.imageUrl} alt={content.about.imageAlt || ui.ourTeam} />
          : preview && <PhotoSlot className="cl-about-slot" ratio="8 / 9" title="Foto del equipo" hint="Opcional · vertical, 600 × 680 px" />}
        <div>
          <Head section={content.about} align="is-left" />
          {paragraphs(content.about.text).map((line, i) => <p key={i}>{rich(line)}</p>)}
          {content.about.signature && <p className="cl-signature">— {content.about.signature}</p>}
        </div>
      </div></section>}

      {photoSection(content.showcase) && <section {...edit('showcase')} className="cl-section"><div className="cl-wrap cl-w-760">
        <Head section={content.showcase} />
        {showcaseVideo ? <SectionVideo source={showcaseVideo} section={content.showcase} labels={labels} label={content.showcase.title || ui.showcaseVideo} className="cl-showcase-media" />
          : photo(content.showcase, { ratio: '1', title: 'Foto o video con todo lo que viene adentro', hint: 'Cuadrada, 1200 × 1200 px. La sección se publica cuando subís la foto o el video.' })}
      </div></section>}

      {content.benefits.enabled && content.benefits.items.length > 0 && <section {...edit('benefits')} className="cl-section is-cream"><div className="cl-wrap cl-w-640">
        <Head section={content.benefits} />
        <KitMedia labels={labels} ui={ui} section={content.benefits} preview={preview} />
        <ol className="cl-kit">{content.benefits.items.map((item, index) => <li key={index}><span aria-hidden="true">{index + 1}</span><div><h3>{item.title}</h3>{item.description && <p>{item.description}</p>}</div></li>)}</ol>
        {content.summary.enabled && <div className="cl-total">
          {totals.savings > 0 && <p>{labels.reference} <del>{money(totals.reference)}</del></p>}
          <p className="cl-total-today">{labels.today} <strong>{money(offer.main.price)}</strong></p>
          {cta(content.summary.ctaText || closing.ctaText, 'is-big')}
          {(content.summary.note || trustText) && <small>{content.summary.note || trustText}</small>}
        </div>}
      </div></section>}

      {proof.enabled && (proof.items.length > 0 || proof.customers > 0 || proof.rating > 0 || proof.satisfaction > 0) && <section {...edit('socialProof')} className="cl-section is-cream"><div className="cl-wrap cl-w-1450">
        <Head section={proof} />
        {proof.items.length > 0 && <div className="cl-testis" tabIndex={0} role="region" aria-label={ui.testimonials}>{proof.items.map((item, index) => <Testimonial labels={labels} language={language} ui={ui} key={index} item={item} />)}</div>}
        {(proof.customers > 0 || proof.rating > 0 || proof.satisfaction > 0) && <div className="cl-metrics">
          {proof.customers > 0 && <p><strong>{number(proof.customers)}+</strong><span>{labels.customers}</span></p>}
          {proof.rating > 0 && <p><strong>{number(proof.rating)}</strong><span>{labels.rating}</span></p>}
          {proof.satisfaction > 0 && <p><strong>{proof.satisfaction}%</strong><span>{labels.satisfaction}</span></p>}
        </div>}
        <div className="cl-action">{cta(proof.ctaText)}</div>
      </div></section>}

      {content.comparison.enabled && content.comparison.items.length > 0 && <section {...edit('comparison')} className="cl-section"><div className="cl-wrap cl-w-1000">
        <Head section={{ ...content.comparison, eyebrow: '' }} />
        <div className="cl-paths">{content.comparison.items.map((item, index) => <article key={index} className={item === highlighted ? 'is-best' : ''}>
          {item === highlighted && content.comparison.badge && <span className="cl-paths-badge">{content.comparison.badge}</span>}
          <h3>{item.title}</h3>
          <ul>{paragraphs(item.description).map((line, i) => <li key={i}><span aria-hidden="true">{item === highlighted ? <Check /> : <X />}</span>{line}</li>)}</ul>
          {item === highlighted && cta(content.comparison.ctaText)}
        </article>)}</div>
      </div></section>}

      {content.valueStack.enabled && <section {...edit('valueStack')} className="cl-section cl-dark"><div className="cl-wrap cl-w-640">
        <Head section={content.valueStack} tone="is-gold" />
        <div className="cl-stack">
          <ul>
            <li><Check aria-hidden="true" /><p>{offer.main.name}{offer.main.description && <small className="cl-stack-product">{offer.main.description}</small>}</p><b>{offer.main.compareAtPrice > offer.main.price ? <del>{money(offer.main.compareAtPrice)}</del> : money(offer.main.price)}</b></li>
            {offer.bonuses.map((bonus, index) => <li key={bonus.productId}><Check aria-hidden="true" /><p>{formatLandingText(labels.bonusNumber, { numero: index + 1 })} · {bonus.name}{bonus.description && <small className="cl-stack-product">{bonus.description}</small>}</p><b>{bonus.referenceValue > 0 ? <del>{money(bonus.referenceValue)}</del> : labels.free}</b></li>)}
            {content.valueStack.items.map((item, index) => <li key={index}><Check aria-hidden="true" /><p>{item.title}{item.description && <small>{item.description}</small>}</p><b>{labels.included}</b></li>)}
          </ul>
          <div className="cl-stack-total">
            {totals.savings > 0 && <p>{labels.reference} <del>{money(totals.reference)}</del></p>}
            <p className="cl-stack-today">{labels.today} <strong>{money(offer.main.price)}</strong></p>
            {totals.savings > 0 && <span>{formatLandingText(labels.savings, { importe: money(totals.savings) })}</span>}
          </div>
        </div>
        <div className="cl-action">{cta(content.valueStack.ctaText, 'is-big')}{(content.valueStack.note || trustText) && <p className="cl-trust">{content.valueStack.note || trustText}</p>}</div>
      </div></section>}

      {guarantee && <section {...edit('guarantee')} className="cl-section is-cream-end"><div className="cl-wrap cl-w-600"><div className="cl-guarantee">
        <span aria-hidden="true"><ShieldCheck /></span>
        <h2>{rich(content.guarantee.title || guaranteeLabel)}</h2>
        {paragraphs(content.guarantee.text).map((line, i) => <p key={i}>{rich(line)}</p>)}
        {cta(content.guarantee.ctaText)}
      </div></div></section>}

      {risk.enabled && (risk.title || risk.text || risk.imageUrl) && <section {...edit('riskFree')} className="cl-section"><div className="cl-wrap cl-w-760"><div className="cl-risk">
        {risk.imageUrl ? <img className="cl-risk-seal" src={risk.imageUrl} alt={risk.imageAlt} loading="lazy" decoding="async" /> : <span className="cl-risk-seal is-shield" aria-hidden="true"><ShieldCheck /></span>}
        <div>
          {risk.title && <h2>{rich(risk.title)}</h2>}
          {paragraphs(risk.text).map((line, i) => <p key={i}>{rich(line)}</p>)}
        </div>
      </div></div></section>}

      {content.faq.enabled && content.faq.items.length > 0 && <section {...edit('faq')} className="cl-section"><div className="cl-wrap cl-w-680">
        <Head section={{ ...content.faq, eyebrow: '' }} />
        <div className="cl-faq">{content.faq.items.map((item, index) => <details key={index}><summary>{item.question}<Plus aria-hidden="true" /></summary>{paragraphs(item.answer).map((line, i) => <p key={i}>{line}</p>)}</details>)}</div>
      </div></section>}

      {closing.enabled && <section {...edit('closing')} className="cl-section cl-closing"><div className="cl-wrap cl-w-560">
        <h2>{closing.title ? rich(closing.title) : heroHeading}</h2>
        {closing.text && <p>{rich(closing.text)}</p>}
        {cta(closing.ctaText, 'is-big')}
        {(closing.note || trustText) && <p className="cl-trust">{closing.note || trustText}</p>}
      </div>{hero.footnote && <p className="cl-closing-footnote">{hero.footnote}</p>}</section>}

      {hasCombo && <section ref={comboRef} className="cl-section cl-combo-section" aria-labelledby="cl-combo-title" {...edit('combo')}><div className="cl-wrap cl-w-520"><div className="cl-combo">
        {combo.eyebrow && <span className="cl-pill">{combo.eyebrow}</span>}
        <h2 id="cl-combo-title">{combo.title || 'Your order'}</h2>
        <ComboRow item={offer.main} money={money} ui={ui} discountText={discountText} checked locked />
        {combo.upsellText && <p className="cl-combo-lead">{combo.upsellText}</p>}
        {upsells.map(upsell => <ComboRow key={upsell.productId} item={upsell} money={money} ui={ui} discountText={discountText} extra checked={selected.includes(upsell.productId)} onToggle={() => toggle(upsell.productId)} />)}
        {upsells.length > 1 && combo.allText && <button type="button" className="cl-combo-all" aria-pressed={allSelected} onClick={() => setSelected(allSelected ? [] : upsells.map(upsell => upsell.productId))}>{allSelected ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}{allSelected ? labels.allAdded : combo.allText}</button>}
        {order.savings > 0 && <p className="cl-combo-savings"><PiggyBank aria-hidden="true" />{formatLandingText(labels.comboSavings, { importe: money(order.savings) })}</p>}
        <p className="cl-combo-total" aria-live="polite"><span>{labels.total}</span><strong>{money(order.total)}</strong></p>
        <button type="button" className="cl-btn is-wide" onClick={pay} disabled={!pay}>{combo.ctaText || 'Go to checkout'}<ArrowRight aria-hidden="true" /></button>
        {combo.note && <p className="cl-combo-note"><LockKeyhole aria-hidden="true" />{combo.note}</p>}
      </div></div></section>}
    </main>
    <footer {...edit('identity')} className="cl-footer"><div className="cl-wrap">
      <p>© {new Date().getFullYear()} {content.footer.brandName || store.name}. {labels.rights}</p>
      {(content.footer.termsUrl || content.footer.privacyUrl) && <nav aria-label={ui.legal}>{content.footer.termsUrl && <a href={content.footer.termsUrl} target="_blank" rel="noreferrer">{labels.terms}</a>}{content.footer.privacyUrl && <a href={content.footer.privacyUrl} target="_blank" rel="noreferrer">{labels.privacy}</a>}</nav>}
    </div></footer>
    {hasSticky && <aside ref={stickyRef} className="cl-sticky" aria-label={ui.buyNow} {...edit('combo')}><div>
      <strong>{money(order.total)}</strong>
      <button type="button" className="cl-btn is-blue" onClick={pay} disabled={!pay}>{(hasCombo && combo.ctaText) || closing.ctaText || hero.ctaText || 'Buy now'}<ArrowRight aria-hidden="true" /></button>
    </div></aside>}
  </div>;
}
