import { offerPath, productsPath } from '@/lib/panel-routes.js';
import { EditedInOriginal, StoreNotReady, useStoreWorkspace, useTranslatePending } from './StoreWorkspace.jsx';
import { storeProductCopy } from '../../shared/product-copy.js';
import { findLanguage } from '../../shared/languages.js';
import { mainDiscountPrices } from '../../shared/post-purchase.js';
import { POST_LABEL_FIELDS, POST_LABEL_GROUPS, postLabelDefaults, POST_OPTIONAL_FIELDS, POST_OPTION_FIELDS, POPUP_OPTION_FIELDS, LANDING_EXIT_FIELDS, LANDING_EXIT_OPTIONAL_FIELDS, BACK_POPUP_FIELDS, BACK_POPUP_OPTIONAL_FIELDS, postOptions, popupOptions, landingExitConfig, backPopupConfig, offerProductText, PURCHASE_PREVIEW_STATES, POPUP_PREVIEW_TARGETS } from '../../shared/purchase-copy.js';
import { CHECKOUT_FIELDS, CHECKOUT_OPTIONAL_FIELDS } from '../../shared/checkout-copy.js';
import { CopyFields, CopyGroup, OptionFields } from './PurchaseCopyFields.jsx';
import PopupJourney from './PopupJourney.jsx';
import { LANDING_LABEL_FIELDS, NOTICE_REGIONS } from '../../shared/landing-copy.js';
import { Tabs } from 'radix-ui';
import CheckoutContentFields from './CheckoutContentFields.jsx';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { LANDING_SECTIONS as SECTIONS, LANDING_TABS, PURCHASE_TABS, landingSectionTab } from '../../shared/landing-sections.js';
import { purchaseAccent, purchasePending, withPurchase } from '../../shared/purchase-content.js';
import { classicAccent } from '../../shared/classic-design.js';
import { discountedPrice } from '@/storefront/downsell.js';
import { finalPostPurchasePercent } from '../../shared/post-purchase.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, ChevronDown, Eye, LoaderCircle, Map as MapIcon, Monitor, Plus, RotateCcw, Smartphone, Trash2, TriangleAlert } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText, formatDate } from '@/lib/format.js';
import { landingUrls } from '@/lib/site.js';
import { normalizeContent, mergeGeneratedContent } from '@/templates/content.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { ImageField, SectionVideoField, VideoField, UploadContext, useMediaUpload } from './ImageField.jsx';
import { Switch } from '@/components/ui/switch';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import StoreOfferSummary from './StoreOfferSummary.jsx';
import LandingFrame from './LandingFrame.jsx';
import LandingWizard from './LandingWizard.jsx';
import { landingAttention } from './landing-attention.js';

const MARKS = 'Usá *asteriscos* para resaltar una parte y **dobles** para negrita.';
// Icons a highlight card can show; the keys match FEATURE_ICONS in the landing.
const CARD_ICONS = { check: 'Tilde', clock: 'Reloj', wallet: 'Billetera', grid: 'Variedad', book: 'Libro', target: 'Objetivo', growth: 'Crecimiento', strength: 'Fuerza', brain: 'Cerebro', heart: 'Corazón', star: 'Estrella', bolt: 'Rayo', gift: 'Regalo', shield: 'Escudo', settings: 'Ajustes', cart: 'Carrito', mail: 'Correo', sparkles: 'Destellos' };
const newFeature = () => ({ title: '', description: '', icon: 'check' });
const newTestimonial = () => ({ name: '', quote: '', photoUrl: '', imageUrl: '', verified: false, format: 'quote', openingMessage: '', closingMessage: '' });


// One form per landing section, in the order the visitor sees them. The header carries
// what the section still needs, so nothing has to be opened to find out.
function Section({ id, description, hidden = false, attention, children, defaultOpen = false }) {
  const [number, title] = SECTIONS[id];
  const needs = hidden ? [] : attention?.needs ?? [];
  const extras = hidden ? [] : attention?.extras ?? [];
  const list = items => <ul>{items.map((item, index) => <li key={index}>{item.text}</li>)}</ul>;
  return <details id={id} className={`landing-form-section ${needs.length > 0 ? 'needs-attention' : ''}`} open={defaultOpen || undefined}>
    <summary><span className="landing-section-number">{number}</span><span><strong>{title}{hidden && <em className="landing-section-off">Oculta</em>}</strong><small>{description}</small>
      {(needs.length > 0 || extras.length > 0) && <span className="landing-section-flags">
        {needs.length > 0 && <em className="landing-flag is-need"><TriangleAlert aria-hidden="true" />{needs.length === 1 ? needs[0].label : `${needs.length} pendientes`}</em>}
        {extras.length > 0 && <em className="landing-flag">{extras.length === 1 ? `Opcional: ${extras[0].label.toLowerCase()}` : `${extras.length} opcionales`}</em>}
      </span>}
    </span><ChevronDown aria-hidden="true" /></summary>
    <div className="landing-section-fields">
      {needs.length > 0 && <div className="landing-attention is-need" role="note"><strong><TriangleAlert aria-hidden="true" />Necesita tu atención</strong>{list(needs)}</div>}
      {extras.length > 0 && <div className="landing-attention" role="note"><strong>Opcional · la IA no lo completa</strong>{list(extras)}</div>}
      {children}
    </div>
  </details>;
}

export default function LandingEditPage() {
  const { storeId } = useParams();
  const { hash } = useLocation();
  const landing = useQuery(api.landings.getForStore, { storeId });
  const custom = useQuery(api.landings.getForStore, { storeId, type: 'custom' });
  const saved = useQuery(api.stores.get, { id: storeId });
  // The store with what it sells: null while its offer has no main product or it has no price for it.
  const store = useQuery(api.stores.sale, { id: storeId });
  const products = useQuery(api.products.list, saved ? { offerId: saved.offerId } : 'skip');
  const content = useQuery(api.offers.get, saved ? { id: saved.offerId } : 'skip');
  const { offer } = useStoreWorkspace();
  const translatePending = useTranslatePending(saved?.offerId);
  const saveDraft = useMutation(api.landings.saveDraft);
  const publish = useMutation(api.landings.publish);
  const upload = useMediaUpload();
  // Checkout, popups and post-purchase moved to the checkout's own editor: old links follow.
  if (landingSectionTab(hash.slice(1)) !== 'landing') return <Navigate to={`/panel/tiendas/${storeId}/checkout${hash}`} replace />;
  if (landing === undefined || custom === undefined || saved === undefined || store === undefined || (saved && (!products || content === undefined))) return <PageSkeleton label="Cargando landing" />;
  if (!saved || !content) return <EmptyState title="Esta tienda ya no está disponible" />;
  if (saved.language !== content.sourceLanguage) return <EditedInOriginal store={saved} offer={offer} section="landing" />;
  if (!store) return <StoreNotReady store={saved} />;
  // `withPurchase`: the content was generated or imported whole, the checkout's texts too.
  async function save(form, action, { withPurchase = false } = {}) {
    await saveDraft({ storeId, template: 'classic', draft: form.content, ...(withPurchase && { withPurchase }) });
    if (action !== 'publish') return;
    // The other languages of the offer get what is new translated before it goes live.
    const note = await translatePending();
    await publish({ storeId });
    return note;
  }
  return <UploadContext.Provider value={upload}><LandingConfigurator key={storeId} landing={landing} store={{ ...store, purchaseDraft: content.purchaseDraft, purchasePublished: content.purchasePublished }} products={products} hash={hash} replacesCustom={Boolean(custom?.customPublicationId)} uploading={upload.pending} onSave={save} /></UploadContext.Provider>;
}

// One form for two editors. `scope` 'landing': the landing's sections. `scope` 'purchase':
// checkout, popups and post-purchase, saved and published from Checkout (`landing` is then the
// store's classic landing, if it has one, and `autoAccent` the color the checkout takes without
// one of its own).
export function LandingConfigurator({ scope = 'landing', landing, store, products, hash = '', uploading = false, autoAccent, replacesCustom = false, onSave }) {
  const purchase = scope === 'purchase';
  const tabs = purchase ? PURCHASE_TABS : LANDING_TABS;
  const landingLive = Boolean(landing?.published);
  // A custom landing published in this language keeps showing at the store's address: the
  // classic one is seen in the other languages, and here once the custom one is unpublished.
  const behindCustom = !purchase && replacesCustom;
  // The content is written in the offer's language, which is the one of the store that edits it.
  const savedLanguage = store.language;
  // What each editor starts from. A landing that is new takes the guarantee and links already saved in Checkout.
  const source = purchase ? store.purchaseDraft ?? landing?.draft
    : landing?.draft ? withPurchase(landing.draft, store.purchaseDraft) : withPurchase({}, store.purchaseDraft, { shared: true });
  const [form, setForm] = useState(() => ({ subdomain: store.subdomain ?? '', content: normalizeContent({ ...source, checkout: checkoutConfig({ content: source, store: { language: savedLanguage } }) }, savedLanguage) }));
  // In the landing's editor the checkout's parts are always the ones saved now, not the form's copy.
  const savedPurchase = useMemo(() => purchase || !store.purchaseDraft ? null
    : normalizeContent({ ...store.purchaseDraft, checkout: checkoutConfig({ content: store.purchaseDraft, store: { language: savedLanguage } }) }, savedLanguage), [purchase, store.purchaseDraft, store.checkout, savedLanguage]);
  const formContent = savedPurchase ? withPurchase(form.content, savedPurchase) : form.content;
  const language = savedLanguage;
  const [saving, setBusy] = useState('');
  const busy = saving || (uploading ? 'upload' : '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState('mobile');
  const tabFor = id => tabs.some(tab => tab.id === landingSectionTab(id)) ? landingSectionTab(id) : tabs[0].id;
  const targetFor = tab => ({ popups: 'popup-exit-checkout', checkout: 'checkout', post: 'post' })[tab] ?? 'landing';
  const [activeTab, setActiveTab] = useState(() => tabFor(hash.slice(1)));
  const [previewTarget, setPreviewTarget] = useState(() => targetFor(tabFor(hash.slice(1))));
  const [previewRevision, setPreviewRevision] = useState(0);
  const [postState, setPostState] = useState('offer');
  const [checkoutState, setCheckoutState] = useState('ready');
  const [showPreview, setShowPreview] = useState(false);
  // Post-purchase preview: the modal as the buyer sees it, or its content laid out as a page.
  const [postAsModal, setPostAsModal] = useState(true);
  const [saved, setSaved] = useState(() => JSON.stringify(form));
  const errorRef = useRef(null);
  const checkoutDefaults = checkoutConfig({ content: { ...formContent, checkout: undefined }, store: { language } });
  const content = { ...formContent, checkout: { ...checkoutDefaults, ...formContent.checkout } };
  const storeId = store._id;
  const dirty = JSON.stringify(form) !== saved;
  // Guarantee, brand and legal links are the landing's while it is published.
  const checkoutPending = purchasePending(store.purchaseDraft, store.purchasePublished, { shared: !landingLive });
  const ownParts = value => JSON.stringify(withPurchase(value, {}));
  const pending = purchase ? checkoutPending : landing?.published && ownParts(landing.published) !== ownParts(landing.draft);
  useEffect(() => {
    if (hash) openSection(hash.slice(1));
  }, [hash]);
  useEffect(() => {
    if (!dirty && !uploading) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, uploading]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  const change = (key, patch) => { setNotice(''); setForm(current => ({ ...current, content: { ...current.content, [key]: { ...current.content[key], ...patch } } })); };
  const field = (key, property, label, { multiline = false, hint, ...props } = {}) => <Field label={label} hint={hint}>{ids => {
    const Control = multiline ? Textarea : Input;
    return <Control {...ids} value={content[key][property] ?? ''} onChange={event => change(key, { [property]: event.target.value, ...(key === 'postPurchaseVideo' && property === 'url' && !event.target.value.trim() ? { enabled: false } : {}) })} disabled={Boolean(busy)} {...props} />;
  }}</Field>;
  const labels = section => <fieldset className="landing-item-fields"><legend>Textos adicionales</legend>{Object.entries(LANDING_LABEL_FIELDS).filter(([, config]) => config.section === section).map(([key, config]) => <div key={key}>{field('labels', key, config.label, { maxLength: 240, hint: config.hint })}</div>)}</fieldset>;
  const numberField = (key, property, label, max, step = 1) => <Field label={label}>{ids => <Input {...ids} type="number" min="0" max={max} step={step} value={content[key][property] ?? ''} onChange={event => change(key, { [property]: event.target.value === '' ? undefined : Number(event.target.value) })} disabled={Boolean(busy)} />}</Field>;
  const toggle = (key, label = 'Mostrar esta sección', property = 'enabled') => <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" className="size-5 accent-primary" checked={content[key][property]} onChange={event => change(key, { [property]: event.target.checked })} disabled={Boolean(busy)} />{label}</label>;
  const image = (key, property, label, hint) => <ImageField uploadOnly label={label} hint={hint} value={content[key][property]} onChange={value => change(key, { [property]: value })} disabled={Boolean(busy)} />;
  // A piece with a color of its own; while empty it follows the landing's main color.
  // `inherited` is the color it takes while empty, when that is not the main one.
  const ownColor = (key, property, label, hint, inherited) => <Field label={label} hint={hint}>{ids => <div className="flex flex-wrap items-center gap-3">
    <input {...ids} type="color" className="h-11 w-14 cursor-pointer rounded border" value={content[key][property] || inherited || classicAccent(content.style.accentColor)} onChange={event => change(key, { [property]: event.target.value })} disabled={Boolean(busy)} />
    <span className="text-sm text-muted-foreground">{content[key][property] || (inherited ? 'Usa el color de los botones' : 'Usa el color principal')}</span>
    {content[key][property] && <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => change(key, { [property]: '' })}>{inherited ? 'Volver al color de los botones' : 'Volver al color principal'}</Button>}
  </div>}</Field>;
  // Label, title and subtitle of a section: what the visitor reads first.
  const heading = (key, { eyebrow = true, subtitle = true } = {}) => <>
    {toggle(key)}
    {eyebrow && field(key, 'eyebrow', 'Etiqueta sobre el título (opcional)', { maxLength: 120 })}
    {field(key, 'title', 'Título', { multiline: true, rows: 2, maxLength: 120, hint: `${MARKS} Un salto de línea corta el título en ese punto.` })}
    {subtitle && field(key, 'subtitle', 'Subtítulo (opcional)', { maxLength: 400 })}
  </>;
  const button = (key, label = 'Texto del botón (opcional)') => field(key, 'ctaText', label, { maxLength: 60, hint: 'Si queda vacío, usamos el botón principal.' });
  // Builds the landing from the assistant's texts and saves it as a draft right away.
  // Fields the assistant does not write keep their value; publishing stays a separate step.
  const applyGenerated = async generated => {
    const next = {
      subdomain: form.subdomain,
      content: generated.importedContent ? normalizeContent(generated.importedContent, generated.language) : mergeGeneratedContent(content, generated),
    };
    setError(''); setNotice('');
    try {
      await onSave(next, 'save', { withPurchase: true });
      setSaved(JSON.stringify(next));
      setNotice(generated.importedContent ? 'JSON importado y guardado como borrador. Revisalo antes de publicar.' : 'Landing generada y guardada como borrador. Revisala y publicala.');
    } catch (failure) {
      if (generated.importedContent) throw failure;
      setError(`La landing se generó, pero no se pudo guardar. ${errorText(failure, 'Revisá el formulario y guardá el borrador.')}`);
    }
    setForm(next); setShowPreview(true);
  };
  const changeItem = (key, index, patch) => change(key, { items: content[key].items.map((item, i) => i === index ? { ...item, ...patch } : item) });
  const itemField = (key, index, property, label, { multiline = false, ...props } = {}) => <Field label={label}>{ids => {
    const Control = multiline ? Textarea : Input;
    return <Control {...ids} value={content[key].items[index][property] || ''} onChange={event => changeItem(key, index, { [property]: event.target.value })} disabled={Boolean(busy)} {...props} />;
  }}</Field>;
  const remove = (key, index, label) => <Button type="button" variant="ghost" className="text-destructive" disabled={Boolean(busy)} onClick={() => change(key, { items: content[key].items.filter((_, i) => i !== index) })}><Trash2 aria-hidden="true" />Quitar {label} {index + 1}</Button>;
  const add = (key, label, item, max) => <Button type="button" variant="outline" disabled={Boolean(busy) || content[key].items.length >= max} onClick={() => change(key, { items: [...content[key].items, item] })}><Plus aria-hidden="true" />Agregar {label}</Button>;
  const features = (key, label, max, descriptionLabel = 'Descripción (opcional)') => <>{content[key].items.length === 0 && <p className="text-sm text-muted-foreground">Agregá {label} para mostrar esta sección.</p>}{content[key].items.map((item, index) => <fieldset key={index} className="landing-item-fields"><legend>{label} {index + 1}</legend>
    {itemField(key, index, 'title', 'Título', { maxLength: 240, required: true })}
    {itemField(key, index, 'description', descriptionLabel, { multiline: true, maxLength: 600 })}
    {remove(key, index, label)}
  </fieldset>)}{add(key, label, newFeature(), max)}</>;
  const itemImage = (key, index, property, label) => <ImageField uploadOnly compact label={label} value={content[key].items[index][property]} onChange={value => changeItem(key, index, { [property]: value })} disabled={Boolean(busy)} />;
  const off = key => !content[key].enabled;

  const productForPreview = id => {
    const product = products.find(item => item._id === id);
    if (!product) return product;
    // Unsaved product texts (edited, translated or imported) show across the whole preview.
    const own = formContent.offerProducts?.[id];
    const copy = storeProductCopy(product, language);
    const description = own?.description;
    return { ...product, productId: product._id, ...copy, ...(own?.name !== undefined && { name: own.name }),
      ...(description !== undefined && (product.shortDescription ? { shortDescription: description } : { description })) };
  };
  // The preview paints the checkout as the public one will be: its own color, or the automatic one.
  const shownAccent = purchaseAccent({ own: content.purchaseStyle?.accentColor, quizColor: autoAccent?.quizColor, landingAccent: autoAccent?.landingAccent ?? content.style.accentColor });
  const shownStyle = shownAccent.source === 'landing' ? { ...content.style, accentColor: shownAccent.accentColor } : { accentColor: shownAccent.accentColor, buttonColor: '' };
  const mainProduct = productForPreview(store.offer.mainProductId);
  const postProduct = productForPreview(store.postPurchase.productId);
  // A regular price only shows struck through when it is above what is charged.
  const above = (reference, price) => (reference > price ? reference : undefined);
  const preview = mainProduct ? {
    postPurchaseOffer: store.postPurchase.enabled && postProduct ? {
      ...postProduct, price: store.postPurchase.price,
      ...(store.postPurchase.downsellPercent ? { downsellPercent: store.postPurchase.downsellPercent, downsellPrice: discountedPrice(store.postPurchase.price, store.postPurchase.downsellPercent) } : {}),
      finalPercent: finalPostPurchasePercent(store.postPurchase), finalPrice: discountedPrice(store.postPurchase.price, finalPostPurchasePercent(store.postPurchase)),
    } : null,
    subdomain: form.subdomain,
    downsell: store.downsell?.enabled ? { ...store.downsell, ...mainDiscountPrices(store.offer.price, store.downsell.percent) } : null,
    content: purchase ? { ...content, style: shownStyle } : content, store: { name: store.name, currency: store.currency, language },
    offer: {
      main: { ...mainProduct, price: store.offer.price, compareAtPrice: above(store.offer.compareAtPrice, store.offer.price) },
      bonuses: store.offer.bonuses.flatMap(bonus => {
        const product = productForPreview(bonus.productId);
        return product ? [{ ...product, productId: bonus.productId, referenceValue: bonus.referenceValue }] : [];
      }),
      upsells: [...store.offer.upsells].sort((a, b) => a.displayOrder - b.displayOrder).flatMap(upsell => {
        const product = productForPreview(upsell.productId);
        const reference = above(upsell.compareAtPrice, upsell.price);
        return product ? [{ ...product, productId: upsell.productId, price: upsell.price, ...(reference ? { compareAtPrice: reference } : {}) }] : [];
      }),
    },
  } : null;
  const offerItems = preview ? [preview.offer.main, ...preview.offer.bonuses] : [];
  function changeOfferProduct(productId, patch) {
    // Drop overrides for products that have since been removed from the offer.
    setNotice('');
    setForm(current => {
      const entries = current.content.offerProducts;
      const active = Object.fromEntries(offerItems.filter(item => entries[item.productId])
        .map(item => [item.productId, entries[item.productId]]));
      active[productId] = { ...entries[productId], ...patch };
      return { ...current, content: { ...current.content, offerProducts: active } };
    });
  }
  const urls = store.subdomain ? landingUrls(store.subdomain) : null;
  const checks = landingAttention(content, { bonuses: preview?.offer.bonuses.length ?? 0, upsells: preview?.offer.upsells.length ?? 0, hasCover: Boolean(mainProduct?.coverUrl) });
  const flagged = Object.keys(SECTIONS).filter(id => checks[id] && landingSectionTab(id) === activeTab);
  const todo = flagged.flatMap(id => checks[id].needs.map(item => ({ id, text: item.text })));
  const optional = flagged.reduce((total, id) => total + checks[id].extras.length, 0);
  function selectTab(tab) {
    setActiveTab(tab);
    setShowPreview(false);
    setPreviewTarget(targetFor(tab));
  }
  function openSection(id) {
    selectTab(tabFor(id));
    if (id === 'popupLanding') setPreviewTarget('popup-exit-landing');
    if (id === 'popupCheckout') setPreviewTarget('popup-exit-checkout');
    if (id === 'popupBack') setPreviewTarget('popup-back-checkout');
    if (id === 'popupPost') setPreviewTarget('post');
    if (id === 'postPurchaseDownsell') setPreviewTarget('post-downsell');
    if (id === 'postPurchaseFinal') setPreviewTarget('post-final');
    requestAnimationFrame(() => {
      const element = document.getElementById(id);
      if (!element) return;
      element.open = true;
      element.scrollIntoView({ block: 'start' });
      element.querySelector('summary')?.focus();
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const action = event.nativeEvent.submitter?.value || 'save';
    setBusy(action); setError(''); setNotice('');
    try {
      // `note`: what the seller has to know about the publication (a language left untranslated).
      const note = await onSave(form, action);
      setSaved(JSON.stringify(form));
      setNotice(`${action !== 'publish' ? 'Borrador guardado.' : purchase ? 'Checkout publicado.' : behindCustom ? 'Landing publicada. En este idioma el link sigue mostrando la custom.' : 'Landing publicada.'}${note ? ` ${note}` : ''}`);
    } catch (failure) { setError(errorText(failure, purchase ? 'No se pudo guardar el checkout. Volvé a intentar.' : 'No se pudo guardar la landing. Volvé a intentar.')); }
    finally { setBusy(''); }
  }

  const sectionForms = {
    landing: <>
        <Section id="promotion" attention={checks.promotion} description="La franja fija de arriba con el contador y los avisos de compra" hidden={!content.promotion.enabled} defaultOpen>
          {toggle('promotion', 'Mostrar la barra de oferta')}
          {field('promotion', 'title', 'Título de la barra superior', { maxLength: 160, placeholder: mainProduct?.name, hint: 'Si queda vacío, usamos el nombre del producto principal.' })}
          {ownColor('promotion', 'barColor', 'Color de la barra (opcional)', 'Si no elegís uno, la barra usa el color principal de la landing. El texto y el contador ajustan su contraste automáticamente.')}
          {field('promotion', 'message', 'Mensaje de la oferta', { maxLength: 120, placeholder: 'Oferta de lanzamiento', hint: 'Se muestra junto al nombre del producto y al contador.' })}
          <p className="text-xs leading-6 text-muted-foreground">El contador es simulado: cada visita arranca cerca de los 15 minutos, se comparte con el checkout y vuelve a empezar al llegar a cero. No modifica precios ni bloquea pagos.</p>
          {field('promotion', 'spotsText', 'Texto de cupos', { maxLength: 240, hint: 'Usá {cantidad} para insertar los cupos disponibles.' })}
          {numberField('promotion', 'remainingSpots', 'Cupos disponibles (opcional)', 1000000)}
          <p className="text-xs leading-6 text-muted-foreground">Los cupos se muestran debajo del botón principal cuando cargás una cantidad.</p>
          {toggle('activity', 'Mostrar personas viendo (simulado)', 'viewers')}
          {field('activity', 'viewersText', 'Texto de personas viendo', { maxLength: 240, hint: 'Usá {cantidad} para insertar el número de personas.' })}
          {toggle('activity', 'Mostrar la cantidad de ventas (simulado)', 'salesCount')}
          {field('activity', 'salesText', 'Texto del contador de ventas', { maxLength: 240, hint: 'Usá {cantidad} para insertar un número aleatorio entre 540 y 6490. Se mantiene estable mientras la landing está abierta y no depende de pagos reales.' })}
          {toggle('activity', 'Mostrar avisos de compra de ejemplo', 'notifications')}
          {field('activity', 'purchaseText', 'Texto del aviso de compra', { maxLength: 240, hint: 'Usá {nombre} para insertar el nombre.' })}
          {field('activity', 'purchaseLocationText', 'Texto de ubicación del aviso', { maxLength: 240, hint: 'Usá {ciudad} para insertar la ubicación.' })}
          <Field label="Nombres y ciudades de los avisos" hint="De dónde parecen venir las compras de ejemplo. Se aplica también a los avisos del checkout. Los nombres son ficticios.">{ids =>
            <NativeSelect {...ids} value={content.activity.noticeRegion} disabled={Boolean(busy)} onChange={event => change('activity', { noticeRegion: event.target.value })}>
              {Object.entries(NOTICE_REGIONS).map(([value, region]) => <option key={value} value={value}>{region.label}</option>)}
            </NativeSelect>}</Field>
          <p className="text-xs leading-6 text-muted-foreground">Mientras los textos del aviso sigan en su versión original en inglés, se muestran en el idioma de la tienda.</p>
        </Section>
        <Section id="hero" attention={checks.hero} description="El hero oscuro: etiqueta, título grande y los datos que flotan junto a la foto">
          {field('hero', 'eyebrow', 'Etiqueta sobre el título (opcional)', { maxLength: 120, placeholder: 'En 7 días' })}
          {field('hero', 'title', 'Título principal', { multiline: true, maxLength: 160, placeholder: 'Aprendé a usar Claude desde cero en 7 días y', hint: 'La primera parte del título, en el color base del encabezado.' })}
          {field('hero', 'titleAccent', 'Título principal accent', { multiline: true, maxLength: 160, placeholder: 'tené un asistente que te deja el trabajo hecho', hint: 'Se muestra a continuación, con el color destacado. Opcional; no necesitás usar asteriscos.' })}
          {field('hero', 'subtitle', 'Subtítulo', { multiline: true, maxLength: 400 })}
          <fieldset className="landing-item-fields"><legend>Datos flotantes junto a la foto (opcional)</legend>
            <p className="text-xs text-muted-foreground">Hasta 3 cifras reales de tu producto, por ejemplo “100” y “recetas”. Las filas vacías no se muestran.</p>
            {[0, 1, 2].map(index => {
              const setChip = patch => change('hero', { chips: [0, 1, 2].map(i => ({ value: '', label: '', ...content.hero.chips[i], ...(i === index ? patch : {}) })) });
              return <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
                <Field label={`Dato ${index + 1}`}>{ids => <Input {...ids} maxLength={20} placeholder={['100', '+12', '10'][index]} value={content.hero.chips[index]?.value ?? ''} onChange={event => setChip({ value: event.target.value })} disabled={Boolean(busy)} />}</Field>
                <Field label="Etiqueta">{ids => <Input {...ids} maxLength={40} placeholder={['recetas', 'de Navidad', 'oraciones'][index]} value={content.hero.chips[index]?.label ?? ''} onChange={event => setChip({ label: event.target.value })} disabled={Boolean(busy)} />}</Field>
              </div>;
            })}
          </fieldset>
        </Section>
        <Section id="cover" attention={checks.cover} description="La foto del hero, la calificación, el botón de compra y los avisos de debajo">
          {image('hero', 'imageUrl', 'Foto principal', 'Se muestra inclinada, como un libro, junto al título. Vertical de 800 × 1000 px o cuadrada. Si no subís ninguna, usamos la portada del producto.')}
          {image('hero', 'secondaryImageUrl', 'Segunda foto (opcional)', 'Asoma por detrás de la principal.')}
          {numberField('socialProof', 'rating', 'Calificación con estrellas (0 a 5, opcional)', 5, 0.1)}
          {field('hero', 'ratingText', 'Texto junto a la calificación (opcional)', { maxLength: 120, placeholder: 'La guía definitiva · Edición 2026' })}
          {field('hero', 'ctaText', 'Texto del botón principal', { maxLength: 60 })}
          {field('hero', 'headerCtaText', 'Texto del botón del hero (opcional)', { maxLength: 60, hint: 'Si queda vacío, el hero usa el botón principal.' })}
          {ownColor('hero', 'ctaColor', 'Color del botón del hero (opcional)', 'Solo cambia el botón grande del hero. Si no elegís uno, usa el color de los botones (sección «Identidad y dirección») o, si tampoco hay, el color principal. El texto ajusta su contraste automáticamente.', content.style.buttonColor)}
          {field('hero', 'trustText', 'Línea debajo del botón', { maxLength: 160, placeholder: '15 min por día · Descarga inmediata · Garantía 7 días', hint: 'Se muestra como sellos bajo el botón: separá cada dato con « · ». Si queda vacía, mostramos acceso inmediato, pago seguro y la garantía.' })}
          {field('hero', 'noteTitle', 'Aclaración: pregunta (opcional)', { maxLength: 120, placeholder: '¿Necesito pagar algo aparte?' })}
          {field('hero', 'note', 'Aclaración: respuesta', { multiline: true, maxLength: 240 })}
          {field('hero', 'footnote', 'Nota de formato (opcional)', { maxLength: 160, placeholder: 'Guía 100% digital · incluye versión para imprimir', hint: 'Se repite al pie del cierre.' })}
          <p className="text-xs leading-6 text-muted-foreground">El precio de venta se configura en la oferta de la tienda. El precio tachado sale del precio normal del producto principal o, en tiendas anteriores, de la oferta.</p>
          {labels('cover')}
        </Section>
        <Section id="introduction" attention={checks.introduction} description="La pregunta y los párrafos que siguen a la portada" hidden={off('introduction')}>
          {heading('introduction', { eyebrow: false, subtitle: false })}
          {field('introduction', 'text', 'Texto', { multiline: true, rows: 8, maxLength: 2400, hint: `Separá los párrafos con un salto de línea. ${MARKS}` })}
          {field('introduction', 'badge', 'Frase destacada al final (opcional)', { maxLength: 120, placeholder: 'Acceso inmediato. Tu día 1 empieza hoy.' })}
        </Section>
        <Section id="transformation" attention={checks.transformation} description="Título y una foto grande que muestra el cambio" hidden={off('transformation')}>
          {heading('transformation')}
          {image('transformation', 'imageUrl', 'Foto del antes y después', 'La sección se publica cuando tiene su foto.')}
          {field('transformation', 'imageAlt', 'Descripción de la foto', { maxLength: 240, hint: 'Para quienes usan un lector de pantalla.' })}
        </Section>
        <Section id="painPoints" attention={checks.painPoints} description="Los problemas con los que el lector se identifica" hidden={off('painPoints')}>
          {heading('painPoints')}
          {features('painPoints', 'problema', 12, 'Subtítulo del problema (opcional)')}
          {field('painPoints', 'closingText', 'Frase de cierre (opcional)', { maxLength: 240 })}
          {button('painPoints')}
        </Section>
        <Section id="highlights" attention={checks.highlights} description="Hasta 6 tarjetas con ícono, texto y un dato destacado" hidden={off('highlights')}>
          {heading('highlights')}
          {content.highlights.items.length === 0 && <p className="text-sm text-muted-foreground">Agregá una tarjeta para mostrar esta sección.</p>}
          {content.highlights.items.map((item, index) => <fieldset key={index} className="landing-item-fields"><legend>Tarjeta {index + 1}</legend>
            <Field label="Ícono">{ids => <NativeSelect {...ids} value={item.icon || 'check'} disabled={Boolean(busy)} onChange={event => changeItem('highlights', index, { icon: event.target.value })}>{Object.entries(CARD_ICONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect>}</Field>
            {itemField('highlights', index, 'title', 'Título', { maxLength: 120, required: true, placeholder: 'Fácil de seguir' })}
            {itemField('highlights', index, 'description', 'Texto (opcional)', { multiline: true, maxLength: 600 })}
            {itemField('highlights', index, 'fact', 'Dato destacado con tilde (opcional)', { maxLength: 160, placeholder: 'Más de 60 recetas listas en 20 minutos' })}
            {remove('highlights', index, 'tarjeta')}
          </fieldset>)}
          {add('highlights', 'tarjeta', { title: '', description: '', icon: 'check', fact: '' }, 6)}
        </Section>
        <Section id="offerTimer" attention={checks.offerTimer} description="Recuadro oscuro con el precio grande, el contador en cajas y un botón" hidden={off('offerTimer')}>
          {heading('offerTimer')}
          {field('offerTimer', 'badge', 'Etiqueta sobre el recuadro (opcional)', { maxLength: 60, placeholder: '32% OFF · Solo hoy', hint: 'Si queda vacía y el producto principal tiene precio tachado, mostramos el porcentaje de descuento.' })}
          {field('offerTimer', 'priceNote', 'Línea bajo el precio (opcional)', { maxLength: 120, placeholder: 'Pago único · sin suscripción' })}
          {field('offerTimer', 'text', 'Aviso bajo el contador (opcional)', { multiline: true, maxLength: 400, hint: MARKS })}
          {button('offerTimer')}
          {field('offerTimer', 'note', 'Nota debajo del botón (opcional)', { maxLength: 240, hint: 'Si queda vacía, usamos la línea de confianza de la portada.' })}
          <p className="text-xs leading-6 text-muted-foreground">El contador es el mismo de la barra de oferta y del checkout: simulado, arranca cerca de los 15 minutos y vuelve a empezar al llegar a cero. No modifica precios ni bloquea pagos. El precio y el tachado salen de la oferta de la tienda.</p>
          {labels('offerTimer')}
        </Section>
        <Section id="offer" attention={checks.offer} description="El carrusel oscuro con las portadas de los bonos gratis" hidden={off('bonuses')}>
          {heading('bonuses')}
          <fieldset className="landing-item-fields"><legend>Etiquetas bajo el subtítulo</legend>{[0, 1, 2, 3].map(index => <Field key={index} label={`Etiqueta ${index + 1} (opcional)`}>{ids => <Input {...ids} maxLength={40} value={content.bonuses.chips[index] ?? ''} disabled={Boolean(busy)}
            onChange={event => change('bonuses', { chips: [0, 1, 2, 3].map(i => i === index ? event.target.value : content.bonuses.chips[i] ?? '') })} />}</Field>)}</fieldset>
          {button('bonuses')}
          {field('bonuses', 'note', 'Nota debajo del botón (opcional)', { maxLength: 240 })}
          <StoreOfferSummary store={store} products={products} openInNewTab />
          <p className="text-xs leading-6 text-muted-foreground">Cada tarjeta del carrusel usa la portada, el nombre y la descripción del producto bono. Para cambiar una foto, editá ese producto. Estos enlaces abren otra pestaña para que conserves lo que estás escribiendo.</p>
          {labels('offer')}
        </Section>
        <Section id="bonusCards" attention={checks.bonusCards} description="Una tarjeta por bono, con sus viñetas y la etiqueta de gratis" hidden={off('bonusCards')}>
          {heading('bonusCards')}
          {button('bonusCards')}
          {field('bonusCards', 'note', 'Nota debajo del botón (opcional)', { maxLength: 240 })}
          <p className="text-xs leading-6 text-muted-foreground">Cada tarjeta usa la portada, el nombre, la descripción corta y la descripción del producto bono: cada línea de la descripción es una viñeta (hasta 6). Si el bono tiene valor de referencia en la oferta, se muestra tachado junto a la etiqueta de gratis. Podés usarla junto con el carrusel de bonos o en su lugar. <Link to={productsPath(store.offerId)} target="_blank" rel="noreferrer" className="underline">Editar productos</Link></p>
          {labels('bonusCards')}
        </Section>
        <Section id="steps" attention={checks.steps} description="Los pasos numerados del recorrido" hidden={off('steps')}>
          {heading('steps')}
          {features('steps', 'paso', 7)}
        </Section>
        <Section id="about" attention={checks.about} description="La foto del equipo y su historia" hidden={off('about')}>
          {heading('about')}
          {image('about', 'imageUrl', 'Foto del equipo')}
          {field('about', 'imageAlt', 'Descripción de la foto', { maxLength: 240 })}
          {field('about', 'text', 'Texto', { multiline: true, rows: 8, maxLength: 2400, hint: `Separá los párrafos con un salto de línea. ${MARKS}` })}
          {field('about', 'signature', 'Firma', { maxLength: 120, placeholder: 'El equipo de…' })}
        </Section>
        <Section id="showcase" attention={checks.showcase} description="Una foto o un video grande con todo lo que recibe el comprador" hidden={off('showcase')}>
          {heading('showcase')}
          {image('showcase', 'imageUrl', 'Foto del contenido', 'La sección se publica cuando tiene su foto o su video. Si además cargás un video, se usa como imagen de espera.')}
          {field('showcase', 'imageAlt', 'Descripción de la foto o del video', { maxLength: 240 })}
          <SectionVideoField label="Video del contenido (opcional)" value={content.showcase.videoUrl} onChange={videoUrl => change('showcase', { videoUrl })} disabled={Boolean(busy)} hint="Se reproduce en silencio con el botón ‘Tocá para escuchar’." />
        </Section>
        <Section id="benefits" attention={checks.benefits} description="La lista numerada de lo que incluye y el recuadro con el precio" hidden={off('benefits')}>
          {heading('benefits')}
          {image('benefits', 'imageUrl', 'Foto del kit (opcional)', 'Si además cargás un video, se usa como imagen de espera.')}
          {field('benefits', 'imageAlt', 'Descripción de la foto o del video', { maxLength: 240 })}
          <SectionVideoField label="Video del kit (opcional)" value={content.benefits.videoUrl} onChange={videoUrl => change('benefits', { videoUrl })} disabled={Boolean(busy)} hint="Se reproduce en silencio con el botón ‘Tocá para escuchar’." />
          {features('benefits', 'elemento', 12)}
          <fieldset className="landing-item-fields"><legend>Recuadro con el precio</legend>
            {toggle('summary', 'Mostrar el recuadro con el valor total y el precio de hoy')}
            {button('summary')}
            {field('summary', 'note', 'Nota debajo del botón (opcional)', { maxLength: 240, placeholder: 'Precio de lanzamiento · Descarga inmediata · Garantía 7 días' })}
          </fieldset>
          {labels('benefits')}
        </Section>
        <Section id="socialProof" attention={checks.socialProof} description="Las tarjetas con nombre, estrellas y opinión" hidden={off('socialProof')}>
          {heading('socialProof')}
          {content.socialProof.items.length === 0 && <p className="text-sm text-muted-foreground">Agregá un testimonio para mostrar esta sección.</p>}
          {content.socialProof.items.map((item, index) => <fieldset key={index} className="landing-item-fields"><legend>Testimonio {index + 1}</legend>
            {itemField('socialProof', index, 'name', 'Nombre y ciudad', { maxLength: 120, required: true, placeholder: 'Marta S. · Córdoba' })}
            {itemField('socialProof', index, 'quote', 'Opinión', { multiline: true, maxLength: 1200 })}
            {itemImage('socialProof', index, 'imageUrl', 'Captura o tarjeta ya diseñada (opcional)')}
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-primary" checked={Boolean(item.verified)} disabled={Boolean(busy)} onChange={event => changeItem('socialProof', index, { verified: event.target.checked })} />Mostrar el sello “Compra verificada”</label>
            {remove('socialProof', index, 'testimonio')}
          </fieldset>)}
          {add('socialProof', 'testimonio', newTestimonial(), 12)}
          <fieldset className="landing-item-fields"><legend>Métricas debajo de los testimonios</legend>
            <p className="text-xs text-muted-foreground">Completalas con tus datos. Las que quedan vacías no se muestran. La calificación y los clientes también aparecen junto a las estrellas de la portada.</p>
            {numberField('socialProof', 'rating', 'Calificación (0 a 5)', 5, 0.1)}
            {numberField('socialProof', 'customers', 'Cantidad de clientes', 100000000)}
            {numberField('socialProof', 'satisfaction', 'Satisfacción (%)', 100)}
          </fieldset>
          <p className="text-xs leading-6 text-muted-foreground">Si cargás solo la captura, se muestra esa imagen como tarjeta. Marcá “Compra verificada” únicamente en opiniones de compradores reales. Los testimonios cargados a mano se conservan al volver a generar con IA.</p>
          {button('socialProof')}
          {labels('socialProof')}
        </Section>
        <Section id="comparison" attention={checks.comparison} description="Hasta tres columnas, con tu producto destacado" hidden={off('comparison')}>
          {heading('comparison', { eyebrow: false })}
          {content.comparison.items.map((item, index) => <fieldset key={index} className="landing-item-fields"><legend>Columna {index + 1}</legend>
            {itemField('comparison', index, 'title', 'Nombre del camino', { maxLength: 120, required: true })}
            {itemField('comparison', index, 'description', 'Características', { multiline: true, rows: 4, maxLength: 600, required: true })}
            <p className="text-xs text-muted-foreground">Escribí una característica por línea.</p>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-primary" checked={item.highlighted} disabled={Boolean(busy)} onChange={event => change('comparison', { items: content.comparison.items.map((entry, i) => ({ ...entry, highlighted: i === index ? event.target.checked : false })) })} />Es mi producto: destacarla con tildes y botón</label>
            {remove('comparison', index, 'columna')}
          </fieldset>)}
          {add('comparison', 'columna', { title: '', description: '', highlighted: false }, 3)}
          {field('comparison', 'badge', 'Etiqueta de la columna destacada (opcional)', { maxLength: 60, placeholder: 'El camino corto' })}
          {button('comparison', 'Botón de la columna destacada (opcional)')}
        </Section>
        <Section id="valueStack" attention={checks.valueStack} description="La lista de todo lo que se lleva, con el valor total y el precio de hoy" hidden={off('valueStack')}>
          {heading('valueStack')}
          <p className="text-xs leading-6 text-muted-foreground">La lista se arma sola con el producto principal y los bonos de la tienda, con sus precios tachados o la etiqueta de gratis. El valor total, el precio de hoy y el ahorro se calculan con la oferta.</p>
          {content.valueStack.items.map((item, index) => <fieldset key={index} className="landing-item-fields"><legend>Línea adicional {index + 1}</legend>
            {itemField('valueStack', index, 'title', 'Título', { maxLength: 120, required: true, placeholder: 'Garantía de 14 días' })}
            {itemField('valueStack', index, 'description', 'Detalle (opcional)', { maxLength: 240, placeholder: '100% de tu dinero de vuelta si no te gusta' })}
            {remove('valueStack', index, 'línea adicional')}
          </fieldset>)}
          {add('valueStack', 'línea adicional', { title: '', description: '' }, 6)}
          {button('valueStack')}
          {field('valueStack', 'note', 'Nota debajo del botón (opcional)', { maxLength: 240, hint: 'Si queda vacía, usamos la línea de confianza de la portada.' })}
          {labels('valueStack')}
        </Section>
        <Section id="guarantee" attention={checks.guarantee} description="El recuadro punteado con las condiciones" hidden={off('guarantee')}>
          {toggle('guarantee')}
          <Field label="Días de garantía (opcional)">{ids => <Input {...ids} type="number" min="1" max="365" step="1" value={content.guarantee.days ?? ''} onChange={event => change('guarantee', { days: event.target.value === '' ? undefined : Number(event.target.value) })} disabled={Boolean(busy)} />}</Field>
          {field('guarantee', 'title', 'Título', { maxLength: 120 })}
          {field('guarantee', 'text', 'Condiciones de la garantía', { multiline: true, maxLength: 1200, hint: 'La garantía aparece cuando completás este texto.' })}
          {button('guarantee')}
        </Section>
        <Section id="riskFree" attention={checks.riskFree} description="Un sello subido como imagen junto a una promesa. Es solo visual" hidden={off('riskFree')}>
          {toggle('riskFree')}
          {image('riskFree', 'imageUrl', 'Sello o badge de garantía (opcional)', 'PNG cuadrado con fondo transparente, 400 × 400 px. Sin imagen mostramos un escudo con tu color.')}
          {field('riskFree', 'imageAlt', 'Descripción del sello', { maxLength: 240, placeholder: 'Sello de 14 días de garantía', hint: 'Para quienes usan un lector de pantalla.' })}
          {field('riskFree', 'title', 'Título', { maxLength: 120, hint: MARKS })}
          {field('riskFree', 'text', 'Texto', { multiline: true, maxLength: 1200, placeholder: 'Probalo durante 14 días. Si no te gusta, te devolvemos el 100% de tu dinero.', hint: `Separá los párrafos con un salto de línea. ${MARKS}` })}
          <p className="text-xs leading-6 text-muted-foreground">Esta sección es solo visual: no lee ni cambia la garantía de la tienda, sus días ni lo que se muestra en el checkout.</p>
        </Section>
        <Section id="faq" attention={checks.faq} description="Las dudas que respondés antes de la compra" hidden={off('faq')}>
          {heading('faq', { eyebrow: false })}
          {content.faq.items.map((item, index) => <fieldset key={index} className="landing-item-fields"><legend>Pregunta {index + 1}</legend>{itemField('faq', index, 'question', 'Pregunta', { maxLength: 240, required: true })}{itemField('faq', index, 'answer', 'Respuesta', { multiline: true, maxLength: 1200, required: true })}{remove('faq', index, 'pregunta')}</fieldset>)}
          {add('faq', 'pregunta', { question: '', answer: '' }, 20)}
        </Section>
        <Section id="closing" attention={checks.closing} description="La franja oscura con la última invitación a comprar" hidden={off('closing')}>
          {toggle('closing')}
          {field('closing', 'title', 'Título final', { maxLength: 160, hint: `Si queda vacío, usamos el título principal. ${MARKS}` })}
          {field('closing', 'text', 'Texto (opcional)', { multiline: true, maxLength: 600 })}
          {field('closing', 'ctaText', 'Texto del botón final', { maxLength: 60 })}
          {field('closing', 'note', 'Línea debajo del botón (opcional)', { maxLength: 240, placeholder: 'Descarga inmediata · Garantía 7 días · Actualización mensual' })}
        </Section>
        <Section id="combo" attention={checks.combo} description="El resumen de la compra con los extras y el botón que acompaña al pie" hidden={off('combo')}>
          {toggle('combo', 'Mostrar el armado de la compra con los extras')}
          <p className="text-xs leading-6 text-muted-foreground">{store.offer.upsells.length > 0 ? 'Lista los extras de la tienda con sus precios. Con este bloque activo, los botones de la landing llevan hasta acá y el pago se inicia desde su botón.' : 'Esta tienda no tiene extras cargados: el bloque no se muestra y los botones van directo al checkout.'} <Link to={`/panel/tiendas/${storeId}/precios`} target="_blank" rel="noreferrer" className="underline">Configurar extras y precios</Link></p>
          <p className="text-xs leading-6 text-muted-foreground">Las portadas, las descripciones cortas y los destacados se configuran en cada producto; los precios tachados, en los precios de cada tienda. Los porcentajes se calculan automáticamente. <Link to={productsPath(store.offerId)} className="underline">Editar productos</Link></p>
          {field('combo', 'eyebrow', 'Etiqueta', { maxLength: 120 })}
          {field('combo', 'title', 'Título', { maxLength: 120 })}
          {field('combo', 'upsellText', 'Frase sobre los extras', { maxLength: 120 })}
          {field('combo', 'allText', 'Botón para sumar todos los extras', { maxLength: 60 })}
          {field('combo', 'ctaText', 'Botón para ir a pagar', { maxLength: 60 })}
          {field('combo', 'note', 'Nota debajo del botón', { maxLength: 240 })}
          {toggle('closing', 'Mostrar el botón fijo al pie de la pantalla', 'stickyEnabled')}
          {labels('combo')}
        </Section>
        <Section id="popupLanding" description="El aviso que aparece cuando el visitante está por irse, una vez por sesión">
          <Button type="button" variant="outline" onClick={() => { setPreviewTarget('popup-exit-landing'); setShowPreview(true); }}><Eye aria-hidden="true" />Ver el popup</Button>
          <CopyFields fields={LANDING_EXIT_FIELDS} value={content.landingExit} defaults={landingExitConfig({ store: { language }, content: { ...content, landingExit: {} } })} optional={LANDING_EXIT_OPTIONAL_FIELDS} onChange={patch => change('landingExit', patch)} disabled={Boolean(busy)} />
          <p className="text-xs leading-6 text-muted-foreground">Los popups del checkout y de después del pago se editan en <Link to={`/panel/tiendas/${storeId}/checkout#popupCheckout`} className="underline">Checkout</Link>.</p>
        </Section>
        <Section id="identity" attention={checks.identity} description="Color, marca, enlaces legales y dirección pública">
          <Field label="Color principal" hint="Toda la landing toma este color: botones, fondos, secciones oscuras, bordes y sombras. El checkout, gracias, post-compra y sus popups también lo usan, salvo que elijas un color propio en Checkout. El contraste se ajusta solo. Los botones, la barra de oferta y el botón del hero pueden llevar un color propio.">{ids => <div className="flex items-center gap-3"><input {...ids} type="color" className="h-11 w-14 cursor-pointer rounded border" value={classicAccent(content.style.accentColor)} onChange={event => change('style', { accentColor: event.target.value })} disabled={Boolean(busy)} /><span className="text-sm text-muted-foreground">{classicAccent(content.style.accentColor)}</span></div>}</Field>
          {ownColor('style', 'buttonColor', 'Color de los botones (opcional)', 'Cambia todos los botones de compra de la landing, incluido el botón fijo al pie. Si no elegís uno, usan el color principal. El texto ajusta su contraste automáticamente. El botón del hero puede llevar además un color propio desde la sección «Portada y precio».')}
          {field('footer', 'brandName', 'Marca en el pie de página', { maxLength: 120, hint: 'Si queda vacío, usamos el nombre de la tienda.' })}
          {field('footer', 'termsUrl', 'Términos y condiciones (URL)', { type: 'url' })}{field('footer', 'privacyUrl', 'Política de privacidad (URL)', { type: 'url' })}
          <p className="text-xs leading-6 text-muted-foreground">{urls ? <>Dirección pública: <a href={urls.path} target="_blank" rel="noreferrer" className="break-all underline">{urls.path}</a>. </> : 'Todavía no definiste el subdominio. '}El subdominio se edita en <Link to={`/panel/tiendas/${storeId}/configuracion`} className="underline">Configuración</Link>; el dominio propio requiere configurar dominio y DNS.</p>
          {labels('identity')}
        </Section>
    </>,
    post: <>
      <Section id="postPurchaseCopy" description="Gracias, accesos, estados del pago y textos secundarios" defaultOpen>
        <OptionFields fields={POST_OPTION_FIELDS} value={postOptions(content)} onChange={patch => change('postOptions', patch)} disabled={Boolean(busy)} />
        <p className="text-sm leading-6 text-muted-foreground">Los textos del formulario de pago y el idioma de Stripe están en la pestaña Checkout. En Popups podés ver cuándo aparece cada oferta.</p>
        <div className="grid gap-3">{Object.entries(POST_LABEL_GROUPS).map(([group, title]) => {
          const fields = Object.fromEntries(Object.entries(POST_LABEL_FIELDS).filter(([, field]) => field.group === group));
          return <CopyGroup key={group} title={title} count={Object.keys(fields).length}><CopyFields fields={fields} value={content.postLabels} defaults={postLabelDefaults(language)} optional={POST_OPTIONAL_FIELDS} onChange={patch => change('postLabels', patch)} disabled={Boolean(busy)} /></CopyGroup>;
        })}</div>
      </Section>
        <Section id="postPurchase" attention={checks.postPurchase} description="La oferta que se muestra después del pago">
          <p className="text-sm leading-6 text-muted-foreground">{store.postPurchase.enabled && postProduct ? `Producto: ${postProduct.name}. El precio se toma de la oferta de esta tienda.` : 'La oferta post-compra está desactivada o no tiene un producto. Podés preparar los textos y activarla desde su configuración.'}</p>
          <Link to={`${offerPath(store.offerId)}/post-compra`} target="_blank" rel="noreferrer" className="text-sm underline">Configurar producto y activación</Link>
          <Button type="button" variant="outline" onClick={() => { setPreviewTarget('post'); setShowPreview(true); }}><Eye aria-hidden="true" />Ver post-compra</Button>
          {field('postPurchase', 'eyebrow', 'Texto superior', { maxLength: 120 })}
          {field('postPurchase', 'title', 'Título de la oferta post-compra', { maxLength: 160, hint: 'Si queda vacío, usamos el nombre del producto post-compra.' })}
          {field('postPurchase', 'subtitle', 'Subtítulo de la oferta post-compra', { multiline: true, maxLength: 400 })}
          {field('postPurchase', 'description', 'Descripción de la oferta post-compra', { multiline: true, maxLength: 1200, hint: 'Si queda vacía, usamos la descripción del producto post-compra.' })}
          {field('postPurchase', 'ctaText', 'Botón para aceptar la oferta', { maxLength: 60 })}
          {field('postPurchase', 'declineText', 'Botón para continuar sin la oferta', { maxLength: 60 })}
        </Section>
        <Section id="postPurchaseBenefits" attention={checks.postPurchaseBenefits} description="Qué incluye el producto adicional">{toggle('postPurchaseBenefits')}{field('postPurchaseBenefits', 'title', 'Título de la sección', { maxLength: 120 })}{field('postPurchaseBenefits', 'subtitle', 'Subtítulo (opcional)', { maxLength: 400 })}{features('postPurchaseBenefits', 'beneficio post-compra', 6)}</Section>
        <Section id="postPurchaseVideo" attention={checks.postPurchaseVideo} description="Activá una presentación en video para esta oferta">
          <VideoField label="Video VSL" value={content.postPurchaseVideo.url} onChange={url => change('postPurchaseVideo', { url, ...(!url ? { enabled: false } : {}) })} disabled={Boolean(busy)} hint="Subí el video y activá el switch para mostrarlo." />
          <Field label="Formato del video" hint="Automático usa las proporciones del archivo. También podés elegir el encuadre del modal.">{ids =>
            <NativeSelect {...ids} value={content.postPurchaseVideo.format ?? 'auto'} disabled={Boolean(busy)} onChange={event => change('postPurchaseVideo', { format: event.target.value })}>
              <option value="auto">Automático</option>
              <option value="reel">Reel vertical (9:16)</option>
              <option value="landscape">Horizontal (16:9)</option>
            </NativeSelect>}</Field>
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><Switch aria-label="Mostrar video VSL en post-compra" checked={content.postPurchaseVideo.enabled} disabled={Boolean(busy) || !content.postPurchaseVideo.url.trim()} onCheckedChange={enabled => change('postPurchaseVideo', { enabled })} />Mostrar video VSL en post-compra</label>
          {field('postPurchaseVideo', 'title', 'Título del video (opcional)', { maxLength: 120 })}
          <p className="text-xs leading-6 text-muted-foreground">La IA conserva el archivo subido y el switch. Con el VSL apagado se muestra la portada del producto.</p>
        </Section>
        <Section id="postPurchaseDownsell" attention={checks.postPurchaseDownsell} description="Segundo paso del modal: si dicen que no, el mismo producto más barato">
          <p className="text-xs leading-6 text-muted-foreground">Este paso aparece solo si configurás un descuento para la post-compra en Downsell. El importe y el porcentaje se calculan automáticamente.</p>
          {field('postPurchase', 'downsellTitle', 'Título de la oferta con descuento', { maxLength: 160 })}
          {field('postPurchase', 'downsellText', 'Texto de la oferta con descuento', { multiline: true, maxLength: 1200 })}
          {field('postPurchase', 'downsellCtaText', 'Botón para aceptar el descuento', { maxLength: 60 })}
          <Button type="button" variant="outline" disabled={!preview?.postPurchaseOffer?.downsellPrice} onClick={() => { setPreviewTarget('post-downsell'); setShowPreview(true); }}><Eye aria-hidden="true" />Ver oferta con descuento</Button>
        </Section>
        <Section id="postPurchaseFinal" attention={checks.postPurchaseFinal} description="Último paso: el precio más bajo, cuando el comprador vuelve a la página">
          <p className="text-xs leading-6 text-muted-foreground">Se muestra si el comprador rechazó las ofertas anteriores y vuelve a la pestaña o mueve el mouse fuera de la página. El descuento es 10 puntos más que el de la oferta con descuento (10% si no hay) y se calcula automáticamente.</p>
          {field('postPurchase', 'finalTitle', 'Título de la última oportunidad', { maxLength: 160 })}
          {field('postPurchase', 'finalText', 'Texto de la última oportunidad', { multiline: true, maxLength: 1200 })}
          {field('postPurchase', 'finalCtaText', 'Botón para aceptar el precio final', { maxLength: 60 })}
          <Button type="button" variant="outline" disabled={!preview?.postPurchaseOffer} onClick={() => { setPreviewTarget('post-final'); setShowPreview(true); }}><Eye aria-hidden="true" />Ver última oportunidad</Button>
        </Section>
    </>,
    popups: <>
      <section className="dashboard-card space-y-5 p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Después del pago</h2>
        <p className="text-sm text-muted-foreground">La oferta post-compra activa se abre al terminar la animación de /gracias.</p>
        <OptionFields fields={Object.fromEntries(['postOnReturn', 'postOnExit', 'postDownsell', 'postFinal'].map(key => [key, POPUP_OPTION_FIELDS[key]]))} value={popupOptions(content)} onChange={patch => change('popupOptions', patch)} disabled={Boolean(busy)} />
        <Link className="inline-block text-sm underline underline-offset-4" to={`${offerPath(store.offerId)}/downsell`}>Configurar descuento y video de la oferta principal</Link>
      </section>
      <Section id="popupCheckout" description="Aviso cuando el mouse sale del checkout" defaultOpen>
        <CopyFields maxLength={600} fields={Object.fromEntries(Object.entries(CHECKOUT_FIELDS).filter(([, field]) => field.group === 'exit'))} value={content.checkout} defaults={checkoutDefaults} optional={CHECKOUT_OPTIONAL_FIELDS} onChange={patch => change('checkout', patch)} disabled={Boolean(busy)} />
      </Section>
      <Section id="popupBack" description="Pop-up al pedir un descuento, página de la oferta y pop-up de descuento final"><CopyFields fields={BACK_POPUP_FIELDS} value={content.backPopup} defaults={backPopupConfig({ store: { language }, content: { checkout: content.checkout }, downsell: store.downsell })} optional={BACK_POPUP_OPTIONAL_FIELDS} onChange={patch => change('backPopup', patch)} disabled={Boolean(busy)} />
        {offerItems.length > 0 && <fieldset className="landing-item-fields"><legend>Productos en /oferta</legend>
          <p className="text-sm text-muted-foreground">Se guardan en el producto de la oferta, en {findLanguage(language || 'en')?.name.toLowerCase()}. Los mercados en otros idiomas los reciben traducidos.</p>
          {offerItems.map((item, index) => {
            const text = offerProductText(item, content);
            return <div key={item.productId} className="grid gap-3">
              <Field label={index === 0 ? 'Nombre del producto principal' : `Nombre del bono · ${item.name}`}>{ids => <Input {...ids} required value={text.name} maxLength={120} disabled={Boolean(busy)} onChange={event => changeOfferProduct(item.productId, { name: event.target.value })} />}</Field>
              {index === 0 && <Field label="Descripción del producto principal" hint="Si la dejás vacía, se usa la descripción del producto.">{ids => <Textarea {...ids} value={text.description} maxLength={2000} disabled={Boolean(busy)} onChange={event => changeOfferProduct(item.productId, { description: event.target.value })} />}</Field>}
            </div>;
          })}
        </fieldset>}
      </Section>
      <Section id="popupPost" description="Oferta inicial, descuento y última oportunidad"><p className="text-sm leading-6">Los títulos, descripciones y botones de estas tres variantes se editan en Post-compra. El mapa superior permite ver cada una y sus estados de pago.</p><Button type="button" variant="outline" onClick={() => selectTab('post')}>Editar textos de post-compra</Button></Section>
    </>,
    checkout: <CheckoutContentFields copy={content.checkout} defaults={checkoutDefaults} language={language} onChange={patch => change('checkout', patch)} disabled={Boolean(busy)} storeId={storeId} onOpenPopups={() => openSection('popupCheckout')}>
    <section id="checkoutColor" className="dashboard-card space-y-4 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Color del checkout</h2>
      <Field label="Color" hint="Pinta el checkout, sus popups, /oferta, /gracias y los emails de compra. Sin un color propio usa el de la landing publicada o, si no hay landing publicada, el del quiz. El texto de los botones ajusta su contraste solo.">{ids => <div className="flex flex-wrap items-center gap-3">
        <input {...ids} type="color" className="h-11 w-14 cursor-pointer rounded border" value={classicAccent(shownAccent.accentColor)} onChange={event => change('purchaseStyle', { accentColor: event.target.value })} disabled={Boolean(busy)} />
        <span className="text-sm text-muted-foreground">{shownAccent.source === 'own' ? `Color propio: ${shownAccent.accentColor}` : shownAccent.source === 'quiz' ? 'Automático: el color del quiz' : landingLive ? 'Automático: el color de la landing publicada' : 'Automático'}</span>
        {shownAccent.source === 'own' && <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => change('purchaseStyle', { accentColor: '' })}>Volver al color automático</Button>}
      </div>}</Field>
    </section>
    <Section id="checkoutTimer" description="El texto que acompaña al contador durante el pago" defaultOpen>
      {field('promotion', 'timerLabel', 'Texto del contador en el checkout', { maxLength: 120 })}
      <p className="text-xs leading-6 text-muted-foreground">El contador es el mismo de la landing. Cambiar este texto no modifica precios ni bloquea pagos.</p>
    </Section>
    <details id="checkoutLegal" className="landing-form-section"><summary><span className="landing-section-number" aria-hidden="true">§</span><span><strong>Marca, enlaces legales y garantía</strong><small>{landingLive ? 'Los maneja la landing publicada' : 'Lo que ve el comprador al pagar'}</small></span><ChevronDown aria-hidden="true" /></summary><div className="landing-section-fields">
      {landingLive && <p className="text-sm leading-6 text-muted-foreground" role="note">Con una landing publicada, estos datos son los de la landing para que digan lo mismo en los dos lugares. Editalos en <Link to={`/panel/tiendas/${storeId}/landing#guarantee`} className="underline">Garantía</Link> y en <Link to={`/panel/tiendas/${storeId}/landing#identity`} className="underline">Identidad</Link>, y publicá la landing.</p>}
      <fieldset disabled={landingLive} className="grid gap-4">
      {field('footer', 'brandName', 'Marca', { maxLength: 120, hint: 'Si queda vacía, usamos el nombre de la tienda.' })}
      {field('footer', 'privacyUrl', 'URL de privacidad', { type: 'url' })}
      {field('footer', 'termsUrl', 'URL de términos', { type: 'url' })}
      {toggle('guarantee', 'Activar garantía')}
      {numberField('guarantee', 'days', 'Días de garantía', 365)}
      {field('guarantee', 'text', 'Condiciones de garantía', { multiline: true, maxLength: 1200 })}
      </fieldset>
    </div></details>
    </CheckoutContentFields>,
  };

  return <Tabs.Root value={activeTab} onValueChange={selectTab} className="landing-configurator">
    {purchase ? <div className="mb-6 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-semibold tracking-tight">Textos y diseño del checkout</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">El checkout, sus popups, /oferta, /gracias y la oferta post-compra. Se guardan y publican desde acá, aparte de la landing y del quiz.</p></div><Button type="button" variant="outline" onClick={() => setShowPreview(value => !value)}><Eye aria-hidden="true" />{showPreview ? 'Volver al formulario' : 'Ampliar vista previa'}</Button></div>
      <p className="text-xs leading-6 text-muted-foreground">{dirty ? 'Tenés cambios sin guardar.' : pending ? 'Hay cambios guardados sin publicar.' : store.purchasePublished ? 'Lo publicado está al día.' : 'Todavía sin publicar.'}</p>
    </div> : <div className="mb-6 space-y-3">
      <Button asChild variant="ghost" className="-ml-3"><Link to={`/panel/tiendas/${storeId}`}><ArrowLeft aria-hidden="true" />Inicio de la tienda</Link></Button>
      <div className="flex flex-wrap items-start justify-between gap-4"><div><span className="text-xs font-semibold uppercase tracking-widest text-primary">Landing clásica</span><h1 className="mt-2 text-3xl font-semibold tracking-tight">Configurá tu landing</h1><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Las secciones de tu landing, en el orden en que las ve el visitante. El checkout, sus popups y la post-compra se configuran en <Link to={`/panel/tiendas/${storeId}/checkout`} className="underline">Checkout</Link>.</p></div><Button type="button" variant="outline" onClick={() => setShowPreview(value => !value)}><Eye aria-hidden="true" />{showPreview ? 'Volver al formulario' : 'Ampliar vista previa'}</Button></div>
      <p className="text-xs leading-6 text-muted-foreground">{landing?.publishedAt ? `Publicada el ${formatDate(landing.publishedAt)}.` : 'Todavía sin publicar.'} {dirty ? 'Tenés cambios sin guardar.' : pending ? 'Hay un borrador pendiente de publicar.' : ''}</p>
      {behindCustom && <p className="text-xs leading-6 text-muted-foreground" role="note">En este idioma el link de la tienda muestra la landing custom. Esta landing se ve en los demás idiomas de la oferta, y en este cuando despubliques la custom.</p>}
      {landingLive && checkoutPending && <p className="text-xs leading-6 text-muted-foreground" role="status">El checkout tiene cambios guardados sin publicar. <Link to={`/panel/tiendas/${storeId}/checkout`} className="underline">Publicalos desde Checkout</Link>: publicar la landing no los lleva.</p>}
    </div>}
    {tabs.length > 1 && <Tabs.List className="landing-settings-tabs" aria-label={purchase ? 'Configuración del checkout' : 'Configuración de la landing'}>
      {tabs.map(tab => <Tabs.Trigger key={tab.id} value={tab.id} disabled={Boolean(busy)}>{tab.label}</Tabs.Trigger>)}
    </Tabs.List>}
    {!purchase && <LandingWizard storeId={storeId} content={content} hasContent={Boolean(content.hero.title)} disabled={Boolean(busy)} onApply={applyGenerated} />}
    {(todo.length > 0 || optional > 0) && <section className={`landing-attention-summary ${todo.length > 0 ? 'is-need' : ''}`} aria-labelledby="landing-attention-title">
      <h2 id="landing-attention-title">{todo.length > 0 && <TriangleAlert aria-hidden="true" />}{todo.length > 0 ? `Qué revisar antes de publicar (${todo.length})` : 'Nada pendiente para publicar'}</h2>
      {todo.length > 0 && <ul>{todo.map((item, index) => <li key={index}><button type="button" onClick={() => openSection(item.id)}><span>{SECTIONS[item.id][0]}</span><span><strong>{SECTIONS[item.id][1]}</strong>{item.text}</span></button></li>)}</ul>}
      {optional > 0 && <p>{optional === 1 ? 'Además hay 1 dato opcional que la IA no completa (fotos, cifras o enlaces); está marcado' : `Además hay ${optional} datos opcionales que la IA no completa (fotos, cifras y enlaces); están marcados`} en el encabezado de cada sección.</p>}
    </section>}
    {activeTab === 'popups' && <PopupJourney view={preview} target={previewTarget} hidden={['popup-exit-landing']} onChoose={target => { setPreviewRevision(value => value + 1); setPreviewTarget(target); setPostState('offer'); setShowPreview(true); requestAnimationFrame(() => document.querySelector('.landing-preview-panel')?.scrollIntoView({ block: 'start' })); }} />}
    {tabs.map(tab => <Tabs.Content key={tab.id} value={tab.id} forceMount hidden={activeTab !== tab.id} className="landing-settings-panel">
      <div className={`landing-config-grid ${showPreview ? 'preview-expanded' : ''}`}>
        <form onSubmit={submit} onInvalidCapture={event => { for (let section = event.target.closest('details'); section; section = section.parentElement?.closest('details')) section.open = true; }} className="landing-config-form" aria-busy={Boolean(busy)}>
          {sectionForms[tab.id]}
        <div ref={activeTab === tab.id ? errorRef : undefined} tabIndex={-1}><ErrorAlert>{error}</ErrorAlert></div>
        <div className="landing-save-bar"><div className="flex flex-wrap gap-3"><Button type="submit" name="action" value="save" variant="outline" disabled={Boolean(busy)}>{busy === 'save' && <LoaderCircle className="animate-spin" aria-hidden="true" />}Guardar borrador</Button><Button type="submit" name="action" value="publish" disabled={Boolean(busy)}>{busy === 'publish' && <LoaderCircle className="animate-spin" aria-hidden="true" />}Guardar y publicar</Button></div><p className="text-xs leading-5 text-muted-foreground" role="status">{uploading ? 'Subiendo archivo… Esperá para guardar.' : notice || (dirty ? 'Cambios sin guardar' : 'Tu borrador está al día')}</p></div>
        </form>
        {tab.id === activeTab && (
      <aside className="landing-preview-panel"><div className="landing-preview-toolbar"><div><strong>Vista previa</strong><span>{activeTab === 'checkout' || activeTab === 'popups' ? 'Probá los extras y revisá los textos sin realizar pagos' : 'Hacé clic en una sección para editarla'}</span></div><div className="flex gap-1"><Button type="button" variant={mode === 'desktop' ? 'secondary' : 'ghost'} size="icon" aria-label="Vista de escritorio" aria-pressed={mode === 'desktop'} onClick={() => setMode('desktop')}><Monitor aria-hidden="true" /></Button><Button type="button" variant={mode === 'mobile' ? 'secondary' : 'ghost'} size="icon" aria-label="Vista de celular" aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}><Smartphone aria-hidden="true" /></Button></div></div>{(activeTab === 'popups' || activeTab === 'post') && <div className="landing-preview-actions">{activeTab === 'popups' && <Button type="button" variant="outline" onClick={() => document.querySelector('.popup-journey')?.scrollIntoView({ block: 'start' })}><MapIcon aria-hidden="true" />Mapa de modales</Button>}<Button type="button" variant="outline" onClick={() => setPreviewRevision(value => value + 1)}><RotateCcw aria-hidden="true" />Reiniciar recorrido</Button></div>}<div className="border-b p-3"><Field label="Página de la vista previa">{ids => <NativeSelect {...ids} value={previewTarget} onChange={event => { const target = event.target.value; setPreviewTarget(target); setPostState('offer'); if (purchase) setActiveTab(target.startsWith('popup') ? 'popups' : target === 'checkout' ? 'checkout' : activeTab === 'popups' ? 'popups' : 'post'); }}>{purchase
            ? <><option value="checkout">Checkout</option><option value="post">Post-compra · oferta inicial</option>{Object.entries(POPUP_PREVIEW_TARGETS).filter(([value]) => value !== 'popup-exit-landing').map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="post-downsell">Post-compra · una oportunidad más</option><option value="post-final">Post-compra · última oportunidad</option></>
            : <><option value="landing">Landing principal</option><option value="popup-exit-landing">Popup al salir de la landing</option></>}</NativeSelect>}</Field>{previewTarget.startsWith('post') && <Field className="mt-3" label="Estado de post-compra">{ids => <NativeSelect {...ids} value={postState} onChange={event => setPostState(event.target.value)}>{Object.entries(PURCHASE_PREVIEW_STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect>}</Field>}{previewTarget.startsWith('post') && <label className="mt-3 flex min-h-11 items-center gap-3 text-sm font-medium"><Switch aria-label="Mostrar la oferta como modal" checked={postAsModal} onCheckedChange={setPostAsModal} />Ver como modal</label>}{previewTarget === 'checkout' && <Field className="mt-3" label="Estado del checkout">{ids => <NativeSelect {...ids} value={checkoutState} onChange={event => setCheckoutState(event.target.value)}>{Object.entries({ ready: 'Formulario listo', loadingSecure: 'Carga inicial', loading: 'Cargando medios', processing: 'Procesando pago', unavailable: 'Pagos deshabilitados', error: 'Error de confirmación', loadError: 'Error de carga', methodError: 'Error del medio', sessionError: 'Error al iniciar', changedError: 'Precio actualizado', emailError: 'Falta email', nameError: 'Falta nombre', exit: 'Popup al salir' }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect>}</Field>}</div>{preview ? <LandingFrame previewRevision={previewRevision} view={preview} mode={mode} target={previewTarget} checkoutState={checkoutState} postState={postState} onPostStageChange={stage => setPreviewTarget({ offer: 'post', downsell: 'post-downsell', final: 'post-final' }[stage])} postAsModal={postAsModal} onSelectSection={openSection} /> : <p className="p-6 text-sm">Elegí un producto principal para ver la vista previa.</p>}</aside>
        )}
      </div>
    </Tabs.Content>)}
  </Tabs.Root>;
}
