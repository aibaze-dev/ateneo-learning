import { compareAtPrice } from '../../../shared/local-prices.js';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tabs } from 'radix-ui';
import { Check, ChevronDown, Copy, Eye, LoaderCircle, Map as MapIcon, Monitor, Plus, RotateCcw, Smartphone, Trash2 } from 'lucide-react';
import { OFFER_SECTIONS, STORE_SECTIONS, offerSectionPath, productsPath, storeSectionPath } from '@/lib/panel-routes.js';
import { errorText } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { ErrorAlert, Field } from '@/components/Field.jsx';
import { isDownloadable } from '../../../shared/download.js';
import { storeProductCopy, storeProductCover, storeProductDeliverables } from '../../../shared/product-copy.js';
import { localizeContent } from '../../../shared/localize.js';
import { POST_PURCHASE_PREVIEW_STAGES, discountedPrice, finalPostPurchasePercent, mainDiscountPrices } from '../../../shared/post-purchase.js';
import { POST_EMAIL_DESCRIPTION, POST_FINAL_DELAY, RESULT_STATES, POST_OPTION_FIELDS, POPUP_OPTION_FIELDS, postOptions, popupOptions, PURCHASE_PREVIEW_STATES, POPUP_PREVIEW_TARGETS } from '../../../shared/purchase-copy.js';
import { CHECKOUT_FLAGS, checkoutConfig } from '../../../shared/checkout-copy.js';
import { checkoutColorPrompt, checkoutPending, cleanCheckoutColor, normalizeCheckout, shownCheckout } from '../../../shared/checkout-content.js';
import { CHECKOUT_IDENTITY_MAX } from '../../../shared/limits.js';
import { CHECKOUT_SECTIONS as SECTIONS, CHECKOUT_TABS as TABS, checkoutSectionTab } from '../../../shared/checkout-sections.js';
import { OptionFields } from './OptionFields.jsx';
import PopupJourney from './PopupJourney.jsx';
import CheckoutContentFields from './CheckoutContentFields.jsx';
import CheckoutFrame from './CheckoutFrame.jsx';
import { ColorFields } from './ColorFields.jsx';
import { EmailPreview } from './EmailPreview.jsx';
import { VideoField } from '../media/ImageField.jsx';
import { usePromptCopy } from '../media/usePromptCopy.js';
import { BASE_CURRENCY } from '../../../shared/currencies.js';

const postTargets = Object.fromEntries(Object.entries(POST_PURCHASE_PREVIEW_STAGES).map(([target, stage]) => [stage, target]));
const newBenefit = () => ({ title: '', description: '', icon: 'check' });

// One collapsible part of the form. A link to the editor may open it by its id.
function Section({ id, description, children, defaultOpen = false }) {
  const [number, title] = SECTIONS[id];
  return <details id={id} className="editor-section" open={defaultOpen || undefined}>
    <summary><span className="editor-section-number">{number}</span><span><strong>{title}</strong><small>{description}</small></span><ChevronDown aria-hidden="true" /></summary>
    <div className="editor-section-fields">{children}</div>
  </details>;
}

// The editor of an offer's checkout: /checkout, its popups, /post-purchase and
// the color that paints them. The document is the offer's and is written in its language
// (`checkout.sourceLanguage`); `store` is the market the preview shows it in, with what that
// market sells, and `translation` the texts of that market's language.
export function CheckoutEditor({ offer, checkout, store, products, hash = '', uploading = false, loadingMarket = false, translation, onSave }) {
  const savedLanguage = checkout.sourceLanguage;
  const language = store.language;
  const [form, setForm] = useState(() => normalizeCheckout(checkout.draft, savedLanguage));
  const [saved, setSaved] = useState(() => JSON.stringify(form));
  const [saving, setBusy] = useState('');
  const busy = saving || (uploading ? 'upload' : loadingMarket ? 'loading' : '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState('mobile');
  const tabFor = id => checkoutSectionTab(id);
  const targetFor = tab => ({ popups: 'popup-exit-checkout', checkout: 'checkout', post: 'post' })[tab];
  const [activeTab, setActiveTab] = useState(() => tabFor(hash.slice(1)));
  const [previewTarget, setPreviewTarget] = useState(() => targetFor(tabFor(hash.slice(1))));
  const [previewRevision, setPreviewRevision] = useState(0);
  const [purchase, setPurchase] = useState(null);
  const [postState, setPostState] = useState('offer');
  // Selections belong to the simulated purchase in this market, never to the draft.
  const [selections, setSelections] = useState({});
  const [checkoutState, setCheckoutState] = useState('ready');
  const [showPreview, setShowPreview] = useState(false);
  // Post-purchase preview: the page with the modal it opens with, or the page alone.
  const [postAsModal, setPostAsModal] = useState(true);
  // The color being edited: the preview outlines what it paints, and a little after the seller
  // leaves the field it stops.
  const [colorFocus, setColorFocus] = useState(null);
  const colorTimer = useRef(null);
  useEffect(() => () => clearTimeout(colorTimer.current), []);
  const errorRef = useRef(null);
  const prompt = usePromptCopy();
  // The options of the checkout with the value each one has while the seller has not set it.
  const content = { ...form, checkout: checkoutConfig({ store, content: form }) };
  const storeId = store._id;
  const dirty = JSON.stringify(form) !== saved;
  const pending = checkoutPending(checkout.draft, checkout.published);
  useEffect(() => { if (hash) openSection(hash.slice(1)); }, [hash]);
  useEffect(() => {
    if (!dirty && !uploading) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, uploading]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  // The color can arrive from outside the form: the seller's agent sends it to the draft. A form
  // whose color the seller did not touch follows it; one they changed keeps their choice.
  const draftColor = cleanCheckoutColor(checkout.draft.purchaseStyle?.accentColor ?? '') ?? '';
  const [knownColor, setKnownColor] = useState(draftColor);
  useEffect(() => {
    if (draftColor === knownColor) return;
    setKnownColor(draftColor);
    if (form.purchaseStyle.accentColor !== knownColor) return;
    const next = { ...form, purchaseStyle: { ...form.purchaseStyle, accentColor: draftColor } };
    if (!dirty) setSaved(JSON.stringify(next));
    setForm(next);
    setNotice('El borrador recibió un color nuevo. Revisá la vista previa y publicá.');
  }, [draftColor]);

  const change = (key, patch) => { setNotice(''); setForm(current => ({ ...current, [key]: { ...current[key], ...patch } })); };
  const field = (key, property, label, { multiline = false, hint, ...props } = {}) => <Field label={label} hint={hint}>{ids => {
    const Control = multiline ? Textarea : Input;
    return <Control {...ids} value={content[key][property] ?? ''} onChange={event => change(key, { [property]: event.target.value })} disabled={Boolean(busy)} {...props} />;
  }}</Field>;
  const toggle = (key, label) => <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" className="size-5 accent-primary" checked={Boolean(content[key].enabled)} onChange={event => change(key, { enabled: event.target.checked })} disabled={Boolean(busy)} />{label}</label>;
  const benefits = content.postPurchaseBenefits.items;
  const changeBenefit = (index, patch) => change('postPurchaseBenefits', { items: benefits.map((item, i) => i === index ? { ...item, ...patch } : item) });

  const productForPreview = id => {
    const product = products.find(item => item._id === id);
    if (!product) return product;
    const deliverables = storeProductDeliverables(product, language).map(link => ({ title: link.title, kind: isDownloadable(link) ? 'file' : 'link' }));
    return { deliverables, featured: product.featured, productId: product._id, coverUrl: storeProductCover(product, language), ...storeProductCopy(product, language) };
  };
  const mainProduct = productForPreview(store.offer.mainProductId);
  const postProduct = productForPreview(store.postPurchase.productId);
  // The preview shows the checkout as this market's buyers will read it.
  const previewContent = translation && language !== savedLanguage ? localizeContent(form, {
    source: savedLanguage, texts: new Map(translation.texts), media: new Map(translation.media),
  }) : form;
  const preview = mainProduct ? {
    sender: checkout.sender,
    postPurchaseOffer: store.postPurchase.enabled && postProduct ? {
      ...postProduct, price: store.postPurchase.price,
      compareAtPrice: compareAtPrice(store.postPurchase.price, store.postPurchase.compareAtPrice),
      ...(store.postPurchase.downsellPercent ? { downsellPercent: store.postPurchase.downsellPercent, downsellPrice: discountedPrice(store.postPurchase.price, store.postPurchase.downsellPercent) } : {}),
      finalPercent: finalPostPurchasePercent(store.postPurchase), finalPrice: discountedPrice(store.postPurchase.price, finalPostPurchasePercent(store.postPurchase)),
    } : null,
    subdomain: store.subdomain,
    previewExtras: selections[storeId] ?? [],
    downsell: store.downsell?.enabled ? { ...store.downsell, ...mainDiscountPrices(store.offer.price, store.downsell.percent) } : null,
    content: { ...shownCheckout(previewContent, language), language },
    store: { name: previewContent.footer?.brandName || mainProduct.name, currency: BASE_CURRENCY, language },
    offer: {
      main: { ...mainProduct, price: store.offer.price, compareAtPrice: compareAtPrice(store.offer.price, store.offer.compareAtPrice) },
      bonuses: store.offer.bonuses.flatMap(bonus => {
        const product = productForPreview(bonus.productId);
        return product ? [{ ...product, productId: bonus.productId, referenceValue: bonus.referenceValue }] : [];
      }),
      upsells: [...store.offer.upsells].sort((a, b) => a.displayOrder - b.displayOrder).flatMap(upsell => {
        const product = productForPreview(upsell.productId);
        const reference = compareAtPrice(upsell.price, upsell.compareAtPrice);
        return product ? [{ ...product, productId: upsell.productId, price: upsell.price, ...(reference ? { compareAtPrice: reference } : {}) }] : [];
      }),
    },
  } : null;
  // Explicit jumps start a fresh preview. Navigation within a run keeps the extras,
  // the price paid and the spin, without touching the checkout draft.
  function jump(target, expand = false) {
    setPreviewTarget(target);
    setPreviewRevision(value => value + 1);
    setPostState(target === 'post-thanks' ? 'paid' : 'offer');
    setPostAsModal(true);
    setCheckoutState('ready');
    setPurchase(null);
    if (expand) {
      setShowPreview(true);
      requestAnimationFrame(() => document.querySelector('.editor-preview-viewport')?.scrollIntoView({ block: 'center' }));
    }
  }
  function focusColor(role) {
    clearTimeout(colorTimer.current);
    setColorFocus(role);
  }
  function blurColor() {
    clearTimeout(colorTimer.current);
    colorTimer.current = setTimeout(() => setColorFocus(null), 2500);
  }
  // The page that shows a color, opened in the preview without leaving this tab of the editor.
  function showColorPage(target) {
    setPreviewTarget(target);
    setPreviewRevision(value => value + 1);
    setPostState('offer');
    setPostAsModal(true);
    setCheckoutState('ready');
    setPurchase(null);
  }
  function previewPayment(price) {
    jump('post', showPreview);
    setPurchase({ storeId, price });
    setPostState('celebration');
    setActiveTab('post');
  }
  function followPostPurchase(stage, state, modal) {
    setPreviewTarget(state === 'paid' ? 'post-thanks' : postTargets[stage]);
    setPostState(state);
    setPostAsModal(modal);
  }
  const postStates = Object.entries(PURCHASE_PREVIEW_STATES).filter(([key]) => {
    if (previewTarget === 'post-thanks') return RESULT_STATES.includes(key);
    if (key === 'celebration') return previewTarget === 'post';
    return previewTarget !== 'post-wheel' || key === 'offer' || RESULT_STATES.includes(key);
  });
  function restart() {
    setSelections(current => ({ ...current, [storeId]: [] }));
    if (purchase?.storeId === storeId) {
      jump('checkout', showPreview);
      setActiveTab('checkout');
    } else jump(previewTarget, showPreview);
  }
  function selectTab(tab) {
    setActiveTab(tab);
    setShowPreview(false);
    jump(targetFor(tab));
  }
  function openSection(id) {
    selectTab(tabFor(id));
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
      await onSave(form, action);
      setSaved(JSON.stringify(form));
      setNotice(action === 'publish' ? 'Checkout publicado.' : 'Borrador guardado.');
    } catch (failure) { setError(errorText(failure, 'No se pudo guardar el checkout. Volvé a intentar.')); }
    finally { setBusy(''); }
  }

  const sectionForms = {
    post: <>
      <Section id="postPurchaseCopy" description="Confirmación, accesos y presentación" defaultOpen>
        <OptionFields fields={POST_OPTION_FIELDS} value={postOptions(content)} onChange={patch => change('postOptions', patch)} disabled={Boolean(busy)} />
        <p className="text-sm leading-6 text-muted-foreground">La confirmación y los accesos se muestran en el idioma de cada mercado.</p>
      </Section>
      <Section id="postPurchase" description="La oferta que se muestra después del pago">
        <p className="text-sm leading-6 text-muted-foreground">{store.postPurchase.enabled && postProduct ? `Producto: ${postProduct.name}. El precio se toma de los precios de este mercado.` : 'La oferta post-compra está desactivada o no tiene un producto. Revisá la activación y el precio del mercado.'}</p>
        <Link to={offerSectionPath(offer._id, OFFER_SECTIONS.postPurchase)} target="_blank" rel="noreferrer" className="text-sm underline">Configurar producto y activación</Link>
        <Button type="button" variant="outline" onClick={() => jump('post', true)}><Eye aria-hidden="true" />Ver post-compra</Button>
      </Section>
      <Section id="postPurchaseBenefits" description="Qué incluye el producto adicional">
        {toggle('postPurchaseBenefits', 'Mostrar esta sección')}
        {field('postPurchaseBenefits', 'title', 'Título de la sección', { maxLength: 120 })}
        {field('postPurchaseBenefits', 'subtitle', 'Subtítulo (opcional)', { maxLength: 400 })}
        {benefits.length === 0 && <p className="text-sm text-muted-foreground">Agregá un beneficio para mostrar esta sección.</p>}
        {benefits.map((item, index) => <fieldset key={index} className="editor-item-fields"><legend>Beneficio {index + 1}</legend>
          <Field label="Título">{ids => <Input {...ids} value={item.title} maxLength={240} required onChange={event => changeBenefit(index, { title: event.target.value })} disabled={Boolean(busy)} />}</Field>
          <Field label="Descripción (opcional)">{ids => <Textarea {...ids} value={item.description} maxLength={600} onChange={event => changeBenefit(index, { description: event.target.value })} disabled={Boolean(busy)} />}</Field>
          <Button type="button" variant="ghost" className="text-destructive" disabled={Boolean(busy)} onClick={() => change('postPurchaseBenefits', { items: benefits.filter((_, i) => i !== index) })}><Trash2 aria-hidden="true" />Quitar beneficio {index + 1}</Button>
        </fieldset>)}
        <Button type="button" variant="outline" disabled={Boolean(busy) || benefits.length >= 6} onClick={() => change('postPurchaseBenefits', { items: [...benefits, newBenefit()] })}><Plus aria-hidden="true" />Agregar beneficio</Button>
      </Section>
      <Section id="postPurchaseVideo" description="Activá una presentación en video para esta oferta">
        <VideoField label="Video VSL" value={content.postPurchaseVideo.url} onChange={url => change('postPurchaseVideo', { url, ...(!url ? { enabled: false } : {}) })} disabled={Boolean(busy)} hint="Subí el video y activá el switch para mostrarlo." />
        <Field label="Formato del video" hint="Automático usa las proporciones del archivo. También podés elegir el encuadre del modal.">{ids =>
          <NativeSelect {...ids} value={content.postPurchaseVideo.format ?? 'auto'} disabled={Boolean(busy)} onChange={event => change('postPurchaseVideo', { format: event.target.value })}>
            <option value="auto">Automático</option>
            <option value="reel">Reel vertical (9:16)</option>
            <option value="landscape">Horizontal (16:9)</option>
          </NativeSelect>}</Field>
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><Switch aria-label="Mostrar video VSL en post-compra" checked={content.postPurchaseVideo.enabled} disabled={Boolean(busy) || !content.postPurchaseVideo.url.trim()} onCheckedChange={enabled => change('postPurchaseVideo', { enabled })} />Mostrar video VSL en post-compra</label>
        {field('postPurchaseVideo', 'title', 'Título del video (opcional)', { maxLength: 120 })}
        <p className="text-xs leading-6 text-muted-foreground">Con el VSL apagado se muestra la portada del producto.</p>
      </Section>
      <Section id="postPurchaseDownsell" description="Si dicen que no, una ruleta les da el mismo producto más barato">
        <p className="text-xs leading-6 text-muted-foreground">Aparece en la página al cerrar el modal, y queda ahí detenida en el descuento ganado. Solo se muestra si configurás un descuento para la post-compra en Downsell. Siempre cae en ese descuento, que es el número más alto de la rueda; los demás se calculan a partir de él.</p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="outline" disabled={!preview?.postPurchaseOffer?.downsellPrice} onClick={() => jump('post-wheel', true)}><Eye aria-hidden="true" />Ver la ruleta</Button>
          <Button type="button" variant="outline" disabled={!preview?.postPurchaseOffer?.downsellPrice} onClick={() => jump('post-downsell', true)}><Eye aria-hidden="true" />Ver oferta con descuento</Button>
        </div>
      </Section>
      <Section id="postPurchaseFinal" description={`El precio más bajo, a las ${POST_FINAL_DELAY}`}>
        <p className="text-xs leading-6 text-muted-foreground">{POST_EMAIL_DESCRIPTION} Con los emails y el último descuento activos, el precio baja a las {POST_FINAL_DELAY} aunque falle el envío. El descuento es 10 puntos más que el de la oferta con descuento (10% si no hay) y se calcula automáticamente.</p>
        <Button type="button" variant="outline" disabled={!preview?.postPurchaseOffer} onClick={() => jump('post-final', true)}><Eye aria-hidden="true" />Ver último descuento</Button>
      </Section>
    </>,
    popups: <>
      <section className="dashboard-card space-y-5 p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Después del pago</h2>
        <p className="text-sm text-muted-foreground">La oferta post-compra activa es el contenido de /post-purchase, y además se abre en un modal al terminar la animación.</p>
        <OptionFields fields={Object.fromEntries(['postOnReturn', 'postOnExit', 'postDownsell', 'postEmails', 'postFinal'].map(key => [key, POPUP_OPTION_FIELDS[key]]))} value={popupOptions(content)} onChange={patch => change('popupOptions', patch)} disabled={Boolean(busy)} />
        <Link className="inline-block text-sm underline underline-offset-4" to={offerSectionPath(offer._id, OFFER_SECTIONS.downsell)}>Configurar descuento y video de la oferta principal</Link>
      </section>
      <Section id="popupCheckout" description="Aviso al tocar «Volver a la oferta», volver atrás en móvil o sacar el mouse del checkout" defaultOpen>
        <OptionFields fields={{ showExit: CHECKOUT_FLAGS.showExit }} value={content.checkout} onChange={patch => change('checkout', patch)} disabled={Boolean(busy)} />
      </Section>
      <Section id="popupBack" description="Oferta con descuento y última oportunidad">
        <OptionFields fields={{ backCheckout: POPUP_OPTION_FIELDS.backCheckout }} value={popupOptions(content)} onChange={patch => change('popupOptions', patch)} disabled={Boolean(busy)} />
        <Link to={productsPath(offer._id)} className="text-sm underline">Ver el producto principal y los bonos</Link>
      </Section>
      <Section id="popupPost" description="Oferta inicial, ruleta, descuento y emails">
        <Button type="button" variant="outline" onClick={() => selectTab('post')}>Configurar post-compra</Button>
      </Section>
    </>,
    checkout: <CheckoutContentFields copy={content.checkout} onChange={patch => change('checkout', patch)} disabled={Boolean(busy)} pricesPath={storeId ? storeSectionPath(storeId, STORE_SECTIONS.prices) : undefined} onOpenPopups={() => openSection('popupCheckout')}>
      <section id="checkoutColor" className="dashboard-card space-y-4 p-5 sm:p-6">
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">Colores</h2>
          <p className="text-sm leading-6 text-muted-foreground">Pintan el checkout, sus popups, /oferta, /post-purchase y los emails de compra, en todos los mercados. Elegí el principal y, si querés, el de cada categoría: las que dejes en automático salen del principal. Al editar un color, la vista previa muestra y resalta lo que pinta.</p>
        </div>
        <ColorFields style={form.purchaseStyle} bandOnly={content.checkout.urgencyColor} disabled={Boolean(busy)} active={colorFocus}
          onChange={patch => change('purchaseStyle', patch)} onBandOnly={urgencyColor => change('checkout', { urgencyColor })} onFocus={focusColor} onBlur={blurColor} />
        <div className="space-y-2">
          <Button type="button" variant="outline" disabled={Boolean(prompt.copying)} onClick={() => prompt.copy('color', upload => checkoutColorPrompt({ upload, offerId: offer._id, offerName: offer.name }))}>
            {prompt.copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{prompt.copying ? 'Preparando prompt…' : prompt.copied ? 'Prompt copiado' : 'Copiar prompt de color'}
          </Button>
          <p className="text-xs leading-6 text-muted-foreground">Pegalo en el agente donde armaste tu landing: toma su color principal y lo manda a este borrador. Lo ves acá y lo publicás con «Publicar checkout».</p>
          <ErrorAlert>{prompt.error}</ErrorAlert>
        </div>
      </section>
      <details id="checkoutLegal" className="editor-section"><summary><span className="editor-section-number" aria-hidden="true">{SECTIONS.checkoutLegal[0]}</span><span><strong>{SECTIONS.checkoutLegal[1]}</strong><small>Lo que ve el comprador al pagar</small></span><ChevronDown aria-hidden="true" /></summary><div className="editor-section-fields">
        {field('footer', 'brandName', 'Marca', { maxLength: CHECKOUT_IDENTITY_MAX, hint: 'Si queda vacía, usamos el nombre del producto principal en el idioma del mercado.' })}
        <p className="text-sm text-muted-foreground">Si dejás una URL vacía, el checkout muestra el texto correspondiente sin enlace. Al publicar la dirección, el enlace se activa.</p>
        {field('footer', 'privacyUrl', 'URL de privacidad', { type: 'url' })}
        {field('footer', 'termsUrl', 'URL de términos', { type: 'url' })}
        {field('footer', 'refundUrl', 'URL de la política de devoluciones', { type: 'url' })}
        {field('footer', 'statementDescriptor', 'Nombre del cargo', { maxLength: CHECKOUT_IDENTITY_MAX, hint: 'Copiá el nombre que figura en el resumen de la tarjeta. Se muestra solo en el correo de entrega y no cambia la configuración de Stripe.' })}
        <p className="text-sm leading-6 text-muted-foreground">La garantía de devolución del dinero es de por vida. Se solicita por soporte y también cubre compras anteriores.</p>
      </div></details>
    </CheckoutContentFields>,
  };

  return <Tabs.Root value={activeTab} onValueChange={selectTab} className="editor">
    <div className="mb-6 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-semibold tracking-tight">Diseño y comportamiento</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Los textos de /checkout, /oferta, /post-purchase y sus popups siguen el idioma del mercado. El nombre, la descripción y la portada se toman de cada producto.</p></div><Button type="button" variant="outline" onClick={() => setShowPreview(value => !value)}><Eye aria-hidden="true" />{showPreview ? 'Volver al formulario' : 'Ampliar vista previa'}</Button></div>
      <p className="text-xs leading-6 text-muted-foreground">{dirty ? 'Tenés cambios sin guardar.' : pending ? 'Hay cambios guardados sin publicar.' : checkout.published ? 'Lo publicado está al día.' : 'Se usa el checkout predeterminado.'}</p>
    </div>
    <Tabs.List className="editor-settings-tabs" aria-label="Configuración del checkout">
      {TABS.map(tab => <Tabs.Trigger key={tab.id} value={tab.id} disabled={Boolean(busy)}>{tab.label}</Tabs.Trigger>)}
    </Tabs.List>
    {activeTab === 'popups' && <PopupJourney view={preview} target={previewTarget} onChoose={target => jump(target, true)} />}
    {TABS.map(tab => <Tabs.Content key={tab.id} value={tab.id} forceMount hidden={activeTab !== tab.id} className="editor-settings-panel">
      <div className={`editor-grid ${showPreview ? 'preview-expanded' : ''}`}>
        <form onSubmit={submit} onInvalidCapture={event => { for (let section = event.target.closest('details'); section; section = section.parentElement?.closest('details')) section.open = true; }} className="editor-form" aria-busy={Boolean(busy)}>
          {sectionForms[tab.id]}
          <div ref={activeTab === tab.id ? errorRef : undefined} tabIndex={-1}><ErrorAlert>{error}</ErrorAlert></div>
          <div className="editor-save-bar"><div className="flex flex-wrap gap-3"><Button type="submit" name="action" value="save" variant="outline" disabled={Boolean(busy)}>{busy === 'save' && <LoaderCircle className="animate-spin" aria-hidden="true" />}Guardar borrador</Button><Button type="submit" name="action" value="publish" disabled={Boolean(busy)}>{busy === 'publish' && <LoaderCircle className="animate-spin" aria-hidden="true" />}Publicar checkout</Button></div><p className="text-xs leading-5 text-muted-foreground" role="status">{uploading ? 'Subiendo archivo… Esperá para guardar.' : notice || (dirty ? 'Cambios sin guardar' : 'Tu borrador está al día')}</p></div>
        </form>
        {tab.id === activeTab && <aside className="editor-preview-panel">
          <div className="editor-preview-toolbar">
            <div className="min-w-0 flex-1"><strong>Vista previa</strong><span>Pagos simulados en {BASE_CURRENCY}. No se crean pedidos ni se realizan cobros.</span></div>
            <div className="flex flex-wrap items-center gap-1">
              {activeTab === 'popups' && <Button type="button" variant="outline" onClick={() => document.querySelector('.popup-journey')?.scrollIntoView({ block: 'start' })}><MapIcon aria-hidden="true" />Mapa de modales</Button>}
              <Button type="button" variant="outline" onClick={restart}><RotateCcw aria-hidden="true" />Reiniciar recorrido</Button>
              <Button type="button" variant={mode === 'desktop' ? 'secondary' : 'ghost'} size="icon" aria-label="Vista de escritorio" aria-pressed={mode === 'desktop'} onClick={() => setMode('desktop')}><Monitor aria-hidden="true" /></Button>
              <Button type="button" variant={mode === 'mobile' ? 'secondary' : 'ghost'} size="icon" aria-label="Vista de celular" aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}><Smartphone aria-hidden="true" /></Button>
            </div>
          </div>
          <div className="editor-preview-options">
            <Field label="Página de la vista previa">{ids => <NativeSelect {...ids} value={previewTarget} onChange={event => { const target = event.target.value; jump(target, showPreview); if (target !== 'email') setActiveTab(target.startsWith('popup') ? 'popups' : target === 'checkout' ? 'checkout' : activeTab === 'popups' ? 'popups' : 'post'); }}>
              <option value="checkout">Checkout</option><option value="email">Email de entrega</option><option value="post-thanks">/post-purchase · sin oferta</option><option value="post">/post-purchase · oferta inicial</option>{Object.entries(POPUP_PREVIEW_TARGETS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="post-wheel">/post-purchase · ruleta</option><option value="post-downsell">/post-purchase · precio ganado</option><option value="post-final">/post-purchase · último descuento</option>
            </NativeSelect>}</Field>
            {previewTarget.startsWith('post') && <Field label="Estado de post-compra">{ids => <NativeSelect {...ids} value={postState} onChange={event => {
              setPostState(event.target.value);
              setPreviewRevision(value => value + 1);
            }}>{postStates.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect>}</Field>}
            {previewTarget === 'post' && postState === 'offer' && <label className="col-span-full flex min-h-11 items-center gap-3 text-sm font-medium"><Switch aria-label="Mostrar la oferta como modal" checked={postAsModal} onCheckedChange={checked => { setPostAsModal(checked); setPreviewRevision(value => value + 1); }} />Ver el modal sobre la página</label>}
            {previewTarget === 'checkout' && <Field label="Estado del checkout">{ids => <NativeSelect {...ids} value={checkoutState} onChange={event => setCheckoutState(event.target.value)}>{Object.entries({ ready: 'Formulario listo', loadingSecure: 'Carga inicial', loading: 'Cargando medios', processing: 'Procesando pago', unavailable: 'Pagos deshabilitados', error: 'Error de confirmación', loadError: 'Error de carga', methodError: 'Error del medio', sessionError: 'Error al iniciar', changedError: 'Precio actualizado', emailError: 'Falta email', exit: 'Popup al salir' }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect>}</Field>}
          </div>
          {preview && previewTarget === 'email' ? <EmailPreview offerId={offer._id} storeId={storeId} style={form.purchaseStyle} mode={mode}
            sample={{ storeName: preview.store.name, productName: preview.offer.main.name, price: preview.offer.main.price }} />
          : preview ? <CheckoutFrame key={storeId} onPreviewExtras={ids => setSelections(current => ({ ...current, [storeId]: ids }))} previewRevision={previewRevision} view={preview} mode={mode} target={previewTarget} checkoutState={checkoutState} postState={postState} onPostStageChange={followPostPurchase} postAsModal={postAsModal} onSelectSection={showPreview ? undefined : openSection}
            onTargetChange={target => { setCheckoutState('ready'); setPreviewTarget(target); }} colorFocus={colorFocus} onColorTarget={showColorPage}
            onPreviewPay={previewPayment} purchasePrice={purchase?.storeId === storeId ? purchase.price : null} /> : <p className="p-6 text-sm">La vista previa requiere un mercado con producto principal, traducción y precio.</p>}
        </aside>}
      </div>
    </Tabs.Content>)}
  </Tabs.Root>;
}
