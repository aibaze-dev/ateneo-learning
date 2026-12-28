import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { Check, Copy, ExternalLink, LoaderCircle, Monitor, Rocket, Save, Smartphone } from 'lucide-react';
import { api } from '@/lib/api.js';
import { landingUrls } from '@/lib/site.js';
import { errorText, formatDate } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { StoreNotReady, usePanelContext } from '../PanelContext.jsx';
import { CustomFrame } from '@/storefront/CustomLanding.jsx';
import { cleanCustomHtml, customPriceValues, discountParts, validateCustomHtml } from '../../../shared/custom-landing.js';
import { customAdjustPrompt, customLandingPrompt } from '../../../shared/custom-landing-prompt.js';
import { STORE_SECTIONS, offerCheckoutPath, storeSectionPath } from '@/lib/panel-routes.js';
import { usePromptCopy } from '../media/usePromptCopy.js';
import { LandingBriefStatus } from './LandingBriefStatus.jsx';


export default function CustomLandingPage() {
  const { storeId } = useParams();
  const data = useQuery(api.customLandings.get, { storeId });
  const { store } = usePanelContext();
  const save = useMutation(api.customLandings.save);
  const publish = useMutation(api.customLandings.publish);
  const retryBrief = useMutation(api.customLandings.retryBrief);
  if (data === undefined) return <PageSkeleton label="Cargando landing custom" />;
  if (data === null) return <ErrorAlert>Este mercado no está disponible.</ErrorAlert>;
  // The page fills the HTML with the store's prices: it needs a main product with a price first.
  if (!data.productName && store) return <StoreNotReady store={store} />;
  return <CustomLandingEditor key={storeId} data={data} storeId={storeId} checkoutPath={store ? offerCheckoutPath(store.offerId, storeId, '#checkoutColor') : ''}
    onSave={html => save({ storeId, html })} onPublish={() => publish({ storeId })} onRetry={briefId => retryBrief({ storeId, briefId })} />;
}

// The preview frame keeps the public widths (390 or 1040 px) and is scaled to fit, like CheckoutFrame.
function CustomPreview({ mode, ...frame }) {
  const viewport = useRef(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const [width, height] = mode === 'mobile' ? [390, 844] : [1040, 832];
  const scale = availableWidth ? Math.min(1, availableWidth / width) : 1;
  return <div ref={viewport} className="editor-preview-viewport">
    <div className="editor-preview-canvas" style={{ width: width * scale, height: height * scale }}>
      <CustomFrame {...frame} style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
    </div>
  </div>;
}

// The draft can change from outside the editor: the agent uploads the landing's file, or another
// session saves. `known` is the draft the editor last saw, `html` what the field holds. An untouched
// field follows the new draft; unsaved changes are kept and the seller is told ('conflict').
export function draftArrival({ html, known, saved }) {
  if (saved === known || html === saved) return null;
  return html === known ? 'follow' : 'conflict';
}

// How many of the parts hidden for lack of a discount the note lists.
const HIDDEN_SHOWN = 6;

// `checkoutPath`: where the color of the purchase pages is set, in the offer's checkout.
export function CustomLandingEditor({ data, storeId, checkoutPath = '', onSave, onPublish, onRetry }) {
  const saved = data.html ?? '';
  const [html, setHtml] = useState(saved);
  const [shown, setShown] = useState(saved);
  const [mode, setMode] = useState('mobile');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  // The prompts for the seller's agent: 'landing' (the first export) and 'adjust' (later changes).
  const prompts = usePromptCopy();
  const [notice, setNotice] = useState(false);
  const [known, setKnown] = useState(saved);
  const [arrived, setArrived] = useState(false);
  const arrival = draftArrival({ html, known, saved });
  if (saved !== known) setKnown(saved);
  if (arrival === 'follow') { setHtml(saved); setShown(saved); setError(''); setStatus('El borrador recibió un HTML nuevo. Revisá la vista previa y publicá.'); }
  if (arrival === 'conflict') setArrived(true);
  // Once the field holds the draft again (saved, or the new HTML taken) there is nothing to warn about.
  if (arrived && html === saved) setArrived(false);
  const errors = html.trim() ? validateCustomHtml(html) : [];
  const dirty = html !== saved;
  const live = Boolean(data.live);
  const pending = Boolean(data.pending);
  const { hasDiscount } = customPriceValues({ price: data.price, compareAtPrice: data.compareAtPrice, currency: data.store.currency });
  // What the store is not showing for lack of a regular price: said here, so a missing banner is no surprise.
  const hidden = useMemo(() => hasDiscount ? [] : discountParts(html), [hasDiscount, html]);
  const url = data.subdomain ? landingUrls(data.subdomain).path : '';

  // The preview follows the field once it is valid, so a half-pasted HTML does not flash.
  useEffect(() => {
    if (!html.trim() || validateCustomHtml(html).length) return;
    const timer = setTimeout(() => setShown(html), 400);
    return () => clearTimeout(timer);
  }, [html]);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const run = async (key, action, message) => {
    setBusy(key); setError(''); setStatus('');
    try { await action(); setStatus(message); } catch (failure) { setError(errorText(failure, 'No se pudo completar la operación.')); } finally { setBusy(''); }
  };
  const promptButton = (kind, prompt, label) => <Button type="button" variant="outline" onClick={() => prompts.copy(kind, upload => prompt({ productName: data.productName, images: data.images, upload, storeId: data.store.id }))} disabled={Boolean(prompts.copying)}>
    {prompts.copied === kind ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{prompts.copying === kind ? 'Preparando prompt…' : prompts.copied === kind ? 'Prompt copiado' : label}
  </Button>;
  const saveDraft = () => run('save', () => onSave(html), 'Borrador guardado.');
  const takeArrived = () => { setHtml(saved); setShown(saved); setError(''); setStatus(''); };
  const publishDraft = () => run('publish', async () => { if (dirty) await onSave(html); await onPublish(); }, 'Landing custom publicada.');
  const blocked = Boolean(busy) || !html.trim() || errors.length > 0 || !data.subdomain;

  return <div className="space-y-6">
    <Link to={storeSectionPath(storeId, STORE_SECTIONS.landings)} onClick={event => { if (dirty && !window.confirm('Tenés cambios sin guardar. ¿Salir igual?')) event.preventDefault(); }} className="text-sm text-muted-foreground hover:text-foreground">← Landings</Link>
    <header className="space-y-2">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Landings / Custom</p>
      <h1 className="text-3xl font-semibold tracking-tight">Landing custom</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Copiá el prompt y pegalo en el agente donde ya armaste tu landing (Claude Code, por ejemplo): le explica cómo prepararla para este mercado sin cambiar su diseño y cómo subir el archivo directo acá. Cuando termine, el HTML aparece solo en esta pantalla como borrador: revisá la vista previa y publicá. También podés pegar el HTML a mano. Para pulir después una parte, usá «Copiar prompt de ajustes» y escribí los cambios al final: el agente baja este borrador, toca solo lo que pedís y lo vuelve a subir, sin exportar todo de nuevo ni volver a subir las imágenes. Los botones que van a <code>/checkout</code> abren el checkout del mercado y los precios salen siempre de la oferta actual.</p>
      <p className="text-sm font-medium">{live ? `${data.landing.publishedAt ? `Publicada el ${formatDate(data.landing.publishedAt)}` : 'Publicada'}${pending ? ' · con cambios sin publicar' : ''}` : data.landing ? 'Borrador' : 'Sin configurar'}{dirty ? ' · cambios sin guardar' : ''}</p>
    </header>

    {live && data.landing.briefStatus && <LandingBriefStatus key={data.landing.landingBriefId} row={data.landing} onRetry={onRetry} />}
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="flex flex-wrap gap-2">
        {promptButton('landing', customLandingPrompt, 'Copiar prompt')}
        {/* Once the store has a draft, the next rounds start from it instead of a new export. */}
        {saved && promptButton('adjust', customAdjustPrompt, 'Copiar prompt de ajustes')}
        <Button type="button" variant="outline" disabled={blocked || !dirty} onClick={saveDraft}>{busy === 'save' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}{busy === 'save' ? 'Guardando…' : 'Guardar'}</Button>
        <Button type="button" disabled={blocked || (live && !pending && !dirty)} onClick={publishDraft}>{busy === 'publish' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Rocket aria-hidden="true" />}{busy === 'publish' ? 'Publicando…' : live ? 'Publicar cambios' : 'Publicar'}</Button>
        {live && url && <Button asChild variant="outline"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Ver publicada</a></Button>}
      </div>
      <aside aria-labelledby="custom-variables-title" className="space-y-2 rounded-lg border bg-card p-4 text-sm leading-6">
        <h2 id="custom-variables-title" className="font-semibold">Dónde configurar las variables</h2>
        <p>Al guardar estos valores, la landing publicada los muestra en la próxima visita.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><code>{'{{price}}'}</code> es el precio de venta. Editá el campo «Precio» del producto principal en <Link className="underline" target="_blank" rel="noopener noreferrer" to={storeSectionPath(storeId, STORE_SECTIONS.prices)}>Precios</Link>.</li>
          <li><code>{'{{original_price}}'}</code> es el precio tachado. En esa misma pantalla, cargá el «Precio tachado» del producto principal.</li>
          <li><code>{'{{savings}}'}</code> se calcula automáticamente restando el precio de venta al precio normal.</li>
          <li><code>{'{{currency}}'}</code> muestra el código de la moneda en que la página escribe sus precios: la moneda base o, para quien visita desde otro país, la suya.</li>
          <li><code>{'{{amount:17}}'}</code> es cualquier otro importe que mencione la página (el valor de un bono, lo que costaba algo): el número solo, en la moneda base. Así se convierte igual que los precios; un importe escrito a mano queda siempre como está.</li>
        </ul>
        {!hasDiscount && !hidden.length && <p role="note" className="text-muted-foreground">Este mercado no tiene un precio normal mayor al de venta. La landing oculta el precio tachado y el ahorro.</p>}
      </aside>
    </div>
    {checkoutPath && <p className="text-sm leading-6 text-muted-foreground">El color del checkout, de /post-purchase y de los mails se configura en el <Link className="underline" to={checkoutPath}>Checkout de la oferta</Link>, con su propio prompt.</p>}
    <ErrorAlert>{prompts.error}</ErrorAlert>
    <ErrorAlert>{error}</ErrorAlert>
    {status && <p role="status" className="text-sm">{status}</p>}
    {arrived && dirty && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
      <p>El borrador recibió un HTML nuevo mientras tenías cambios sin guardar. Si guardás, lo reemplazás con lo que hay en el campo.</p>
      <Button type="button" size="sm" variant="outline" onClick={takeArrived}>Usar el HTML nuevo</Button>
    </div>}
    {hidden.length > 0 && <div role="note" className="space-y-2 rounded-lg border bg-card p-4 text-sm leading-6">
      <p className="font-medium">Este mercado no tiene precio tachado, así que no muestra lo siguiente de la landing:</p>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
        {hidden.slice(0, HIDDEN_SHOWN).map((part, index) => <li key={index} className="break-words">{part}</li>)}
        {hidden.length > HIDDEN_SHOWN && <li>y {hidden.length - HIDDEN_SHOWN} más</li>}
      </ul>
      <p>Para que se vea, cargá el «Precio tachado» del producto principal en <Link className="underline" target="_blank" rel="noopener noreferrer" to={storeSectionPath(storeId, STORE_SECTIONS.prices)}>Precios</Link>. Si algo de la lista tiene que verse siempre (un banner, una cuenta regresiva), pedile al agente que le saque <code>data-if="has_discount"</code> o que deje <code>{'{{original_price}}'}</code> y <code>{'{{savings}}'}</code> en un elemento propio.</p>
    </div>}
    {!data.subdomain && <p role="note" className="rounded-lg border bg-card p-4 text-sm">Antes de guardar, definí el subdominio de este mercado en <Link className="underline" to={storeSectionPath(storeId, STORE_SECTIONS.settings)}>Configuración</Link>.</p>}

    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className="space-y-2.5" aria-labelledby="custom-html-label">
        <label id="custom-html-label" htmlFor="custom-html" className="text-sm font-medium">HTML de la landing</label>
        <Textarea id="custom-html" value={html} spellCheck={false} aria-invalid={errors.length > 0} aria-describedby="custom-html-help"
          onChange={event => { setHtml(cleanCustomHtml(event.target.value)); setStatus(''); }}
          placeholder={'<div class="mi-hero">…<a href="/checkout">Comprar por {{price}}</a></div>'}
          className="min-h-[60vh] font-mono text-xs leading-5" />
        {errors.length > 0
          ? <ul id="custom-html-help" className="space-y-1 text-sm text-destructive">{errors.map(item => <li key={item}>{item}</li>)}</ul>
          : <p id="custom-html-help" className="text-xs leading-5 text-muted-foreground">Variables: {'{{price}}'}, {'{{original_price}}'}, {'{{savings}}'}, {'{{currency}}'} y {'{{amount:17}}'} para otros importes. Hasta 400 KB.</p>}
      </section>

      <section className="space-y-3" aria-labelledby="custom-preview-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="custom-preview-title" className="font-semibold">Vista previa</h2>
          <div className="flex gap-1" role="group" aria-label="Tamaño de la vista previa">
            <Button type="button" size="sm" variant={mode === 'mobile' ? 'default' : 'outline'} aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}><Smartphone aria-hidden="true" />Celular</Button>
            <Button type="button" size="sm" variant={mode === 'desktop' ? 'default' : 'outline'} aria-pressed={mode === 'desktop'} onClick={() => setMode('desktop')}><Monitor aria-hidden="true" />Escritorio</Button>
          </div>
        </div>
        {notice && <p role="status" className="rounded-lg border bg-card p-3 text-sm">En la landing publicada, este botón abre el checkout con el precio de la oferta.</p>}
        {shown
          ? <CustomPreview key={mode} mode={mode} title="Vista previa de la landing custom" html={shown} language={data.store.language}
              price={data.price} compareAtPrice={data.compareAtPrice} currency={data.store.currency}
              onCheckout={() => { setNotice(true); setTimeout(() => setNotice(false), 3000); }} />
          : <div className="rounded-xl border border-dashed bg-card px-6 py-12 text-center text-sm text-muted-foreground">Subí o pegá el HTML para ver cómo queda con los precios del mercado.</div>}
      </section>
    </div>
  </div>;
}
