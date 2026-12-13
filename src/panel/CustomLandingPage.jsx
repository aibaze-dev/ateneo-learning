import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { Check, Copy, ExternalLink, LoaderCircle, Monitor, Rocket, Save, Smartphone } from 'lucide-react';
import { api } from '@/lib/api.js';
import { authClient } from '@/lib/auth-client.js';
import { landingUrls } from '@/lib/site.js';
import { errorText, formatDate } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { StoreNotReady, useStoreWorkspace } from './StoreWorkspace.jsx';
import { CustomFrame } from '@/storefront/CustomLanding.jsx';
import { cleanCustomColor, cleanCustomHtml, customAdjustPrompt, customLandingPrompt, customPriceValues, discountParts, validateCustomHtml } from '../../shared/custom-landing.js';
import { classicAccent, classicTheme } from '../../shared/classic-design.js';
import { replaceLabel } from './landing-replace.js';


export default function CustomLandingPage() {
  const { storeId } = useParams();
  const data = useQuery(api.customLandings.get, { storeId });
  const { store } = useStoreWorkspace();
  const save = useMutation(api.customLandings.save);
  const publish = useMutation(api.customLandings.publish);
  const setColor = useMutation(api.customLandings.setColor);
  if (data === undefined) return <PageSkeleton label="Cargando landing custom" />;
  if (data === null) return <ErrorAlert>Esta tienda no está disponible.</ErrorAlert>;
  // The page fills the HTML with the store's prices: it needs a main product with a price first.
  if (!data.productName && store) return <StoreNotReady store={store} />;
  return <CustomLandingEditor key={storeId} data={data} base={`/panel/tiendas/${storeId}`}
    onSave={html => save({ storeId, html })} onColor={color => setColor({ storeId, color })} onPublish={() => publish({ storeId })} />;
}

// The preview frame keeps the public widths (390 or 1040 px) and is scaled to fit, like LandingFrame.
function CustomPreview({ mode, ...frame }) {
  const viewport = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const width = mode === 'mobile' ? 390 : 1040;
  const scale = size.width ? Math.min(1, size.width / width) : 1;
  return <div ref={viewport} className="landing-preview-viewport">
    <div className="landing-preview-canvas" style={{ width: width * scale }}>
      <CustomFrame {...frame} style={{ width, height: size.height ? size.height / scale : '100%', transform: `scale(${scale})`, transformOrigin: 'top left' }} />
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

export function CustomLandingEditor({ data, base, onSave, onColor, onPublish }) {
  const saved = data.html ?? '';
  // The color of the purchase pages that goes with this landing: the agent sends it with its own
  // command, or the seller picks it here. null: the field shows what the draft has.
  const savedColor = cleanCustomColor(data.color) ?? '';
  const [picked, setPicked] = useState(null);
  const color = picked ?? savedColor;
  const sample = classicTheme(color);
  const [html, setHtml] = useState(saved);
  const [shown, setShown] = useState(saved);
  const [mode, setMode] = useState('mobile');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  // Which prompt is being prepared and which one was just copied: 'landing' or 'adjust'.
  const [copied, setCopied] = useState('');
  const [copying, setCopying] = useState('');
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
  // Same address as the classic landing: in this language, publishing here takes its place.
  const url = data.subdomain ? landingUrls(data.subdomain).path : '';
  const replacesClassic = !live && Boolean(data.classicLive);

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
  const copyPrompt = async (kind, prompt) => {
    setCopying(kind); setCopied(''); setError('');
    let failureMessage = 'No se pudo copiar el prompt. Probá de nuevo.';
    const loadPrompt = async () => {
      const { data: upload, error } = await authClient.$fetch('/landings/upload-access', { method: 'GET', cache: 'no-store' });
      if (!upload?.url || !upload.token || error) {
        failureMessage = error?.status === 503
          ? 'Revisá la configuración de UPLOAD_TOKEN en Convex y volvé a copiar el prompt.'
          : 'No se pudo obtener el acceso de subida. Revisá tu sesión de administrador y volvé a intentar.';
        throw new Error(failureMessage);
      }
      return prompt({ productName: data.productName, images: data.images, upload, storeId: data.store.id });
    };
    try {
      // Start the clipboard write during the click, including in browsers with transient activation.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const content = loadPrompt().then(text => new Blob([text], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]);
      } else {
        await navigator.clipboard.writeText(await loadPrompt());
      }
      setCopied(kind); setTimeout(() => setCopied(''), 2000);
    } catch { setError(failureMessage); }
    finally { setCopying(''); }
  };
  const promptButton = (kind, prompt, label) => <Button type="button" variant="outline" onClick={() => copyPrompt(kind, prompt)} disabled={Boolean(copying)}>
    {copied === kind ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copying === kind ? 'Preparando prompt…' : copied === kind ? 'Prompt copiado' : label}
  </Button>;
  const saveDraft = () => run('save', () => onSave(html), 'Borrador guardado.');
  const saveColor = value => run('color', async () => { await onColor(value); setPicked(null); }, value ? 'Color del checkout guardado. Llega a los compradores cuando publicás la landing.' : 'Esta landing ya no marca el color del checkout.');
  const takeArrived = () => { setHtml(saved); setShown(saved); setError(''); setStatus(''); };
  // A color picked and not saved yet is published too: it is what the seller is looking at.
  const publishDraft = () => run('publish', async () => { if (dirty) await onSave(html); if (color !== savedColor) { await onColor(color); setPicked(null); } await onPublish(); }, replacesClassic ? 'Landing custom publicada. En este idioma se muestra en lugar de la clásica.' : 'Landing custom publicada.');
  const blocked = Boolean(busy) || !html.trim() || errors.length > 0 || !data.subdomain;

  return <div className="space-y-6">
    <Link to={`${base}/landings`} onClick={event => { if (dirty && !window.confirm('Tenés cambios sin guardar. ¿Salir igual?')) event.preventDefault(); }} className="text-sm text-muted-foreground hover:text-foreground">← Landings</Link>
    <header className="space-y-2">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Landings / Custom</p>
      <h1 className="text-3xl font-semibold tracking-tight">Landing custom</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Copiá el prompt y pegalo en el agente donde ya armaste tu landing (Claude Code, por ejemplo): le explica cómo prepararla para esta tienda sin cambiar su diseño y cómo subir el archivo directo acá. Cuando termine, el HTML aparece solo en esta pantalla como borrador: revisá la vista previa y publicá. También podés pegar el HTML a mano. Para pulir después una parte, usá «Copiar prompt de ajustes» y escribí los cambios al final: el agente baja este borrador, toca solo lo que pedís y lo vuelve a subir, sin exportar todo de nuevo ni volver a subir las imágenes. Los botones que van a <code>/checkout</code> abren el checkout de la tienda y los precios salen siempre de la oferta actual.</p>
      <p className="text-sm font-medium">{live ? `${data.landing.publishedAt ? `Publicada el ${formatDate(data.landing.publishedAt)}` : 'Publicada'}${pending ? ' · con cambios sin publicar' : ''}` : data.landing ? 'Borrador' : 'Sin configurar'}{dirty ? ' · cambios sin guardar' : ''}</p>
    </header>

    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="flex flex-wrap gap-2">
        {promptButton('landing', customLandingPrompt, 'Copiar prompt')}
        {/* Once the store has a draft, the next rounds start from it instead of a new export. */}
        {saved && promptButton('adjust', customAdjustPrompt, 'Copiar prompt de ajustes')}
        <Button type="button" variant="outline" disabled={blocked || !dirty} onClick={saveDraft}>{busy === 'save' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}{busy === 'save' ? 'Guardando…' : 'Guardar'}</Button>
        <Button type="button" disabled={blocked || (live && !pending && !dirty)} onClick={publishDraft}>{busy === 'publish' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Rocket aria-hidden="true" />}{busy === 'publish' ? 'Publicando…' : live ? 'Publicar cambios' : replacesClassic ? replaceLabel('classic') : 'Publicar'}</Button>
        {live && url && <Button asChild variant="outline"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Ver publicada</a></Button>}
      </div>
      <aside aria-labelledby="custom-variables-title" className="space-y-2 rounded-lg border bg-card p-4 text-sm leading-6">
        <h2 id="custom-variables-title" className="font-semibold">Dónde configurar las variables</h2>
        <p>Al guardar estos valores, la landing publicada los muestra en la próxima visita.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><code>{'{{price}}'}</code> es el precio de venta. Editá el campo «Precio» del producto principal en <Link className="underline" target="_blank" rel="noopener noreferrer" to={`${base}/precios`}>Precios</Link>.</li>
          <li><code>{'{{original_price}}'}</code> es el precio tachado. En esa misma pantalla, cargá el «Precio tachado» del producto principal.</li>
          <li><code>{'{{savings}}'}</code> se calcula automáticamente restando el precio de venta al precio normal.</li>
          <li><code>{'{{currency}}'}</code> muestra el código de la moneda en que la página escribe sus precios: la de la tienda o, para quien visita desde otro país, la suya.</li>
          <li><code>{'{{amount:17}}'}</code> es cualquier otro importe que mencione la página (el valor de un bono, lo que costaba algo): el número solo, en la moneda de la tienda. Así se convierte igual que los precios; un importe escrito a mano queda siempre como está.</li>
        </ul>
        {!hasDiscount && !hidden.length && <p role="note" className="text-muted-foreground">Esta tienda no tiene un precio normal mayor al de venta. La landing oculta el precio tachado y el ahorro.</p>}
      </aside>
    </div>
    <section aria-labelledby="custom-color-title" className="space-y-3 rounded-lg border bg-card p-4 text-sm leading-6">
      <h2 id="custom-color-title" className="font-semibold">Color del checkout</h2>
      <p className="max-w-3xl text-muted-foreground">Con esta landing publicada, el checkout, /oferta, /gracias, sus pop-ups y los mails de compra toman este color. Lo manda el agente con un comando aparte que ya viene en el prompt, o lo elegís acá. Se publica junto con la landing.</p>
      <div className="flex flex-wrap items-center gap-3">
        <input type="color" aria-label="Color del checkout" className="h-11 w-14 cursor-pointer rounded border" value={classicAccent(color)} disabled={!saved || Boolean(busy)} onChange={event => setPicked(event.target.value)} />
        <span className="text-muted-foreground">{color ? color : data.originalColor ? `Sin color propio: el checkout usa el del mercado original (${data.originalColor}).` : 'Sin color: el checkout usa el automático (el del quiz o el naranja por defecto).'}</span>
        {/* Painted with the palette that color gives, as the buttons of the purchase pages are. */}
        {color && <span aria-hidden="true" className="rounded-lg px-3 py-1.5 text-xs font-bold" style={{ background: `linear-gradient(135deg, ${sample['--classic-cta-start']}, ${sample['--classic-cta-end']})`, color: sample['--classic-cta-text'] }}>Así quedan los botones</span>}
        {color !== savedColor && <Button type="button" size="sm" disabled={Boolean(busy)} onClick={() => saveColor(color)}>{busy === 'color' ? 'Guardando…' : 'Guardar color'}</Button>}
        {color !== savedColor && <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setPicked(null)}>Descartar</Button>}
        {savedColor && color === savedColor && <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => saveColor('')}>Quitar color</Button>}
      </div>
      {!saved && <p role="note" className="text-muted-foreground">Guardá primero el HTML de la landing: el color se guarda junto a su borrador.</p>}
      {data.checkoutColor && <p role="note">El checkout tiene un color propio ({data.checkoutColor}) y ese gana sobre el de la landing. Para usar este, tocá «Volver al color automático» en <Link className="underline" to={`${base}/checkout#checkoutColor`}>Checkout</Link> y publicá.</p>}
      {saved && <p className="text-muted-foreground">Mirá cómo queda en la vista previa de <Link className="underline" to={`${base}/checkout`}>Checkout</Link>.</p>}
    </section>
    <ErrorAlert>{error}</ErrorAlert>
    {status && <p role="status" className="text-sm">{status}</p>}
    {arrived && dirty && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
      <p>El borrador recibió un HTML nuevo mientras tenías cambios sin guardar. Si guardás, lo reemplazás con lo que hay en el campo.</p>
      <Button type="button" size="sm" variant="outline" onClick={takeArrived}>Usar el HTML nuevo</Button>
    </div>}
    {hidden.length > 0 && <div role="note" className="space-y-2 rounded-lg border bg-card p-4 text-sm leading-6">
      <p className="font-medium">Esta tienda no tiene precio tachado, así que no muestra lo siguiente de la landing:</p>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
        {hidden.slice(0, HIDDEN_SHOWN).map((part, index) => <li key={index} className="break-words">{part}</li>)}
        {hidden.length > HIDDEN_SHOWN && <li>y {hidden.length - HIDDEN_SHOWN} más</li>}
      </ul>
      <p>Para que se vea, cargá el «Precio tachado» del producto principal en <Link className="underline" target="_blank" rel="noopener noreferrer" to={`${base}/precios`}>Precios</Link>. Si algo de la lista tiene que verse siempre (un banner, una cuenta regresiva), pedile al agente que le saque <code>data-if="has_discount"</code> o que deje <code>{'{{original_price}}'}</code> y <code>{'{{savings}}'}</code> en un elemento propio.</p>
    </div>}
    {replacesClassic && <p role="note" className="rounded-lg border bg-card p-4 text-sm">La landing clásica está publicada en el link de la tienda{url ? <> (<span className="break-all">{url}</span>)</> : ''}. Al publicar esta, las tiendas de este idioma la muestran en su lugar; la clásica sigue publicada para los demás idiomas y vuelve acá si despublicás esta. Guardar no cambia lo que ven tus compradores.</p>}
    {!data.subdomain && <p role="note" className="rounded-lg border bg-card p-4 text-sm">Antes de guardar, definí el subdominio de tu tienda en <Link className="underline" to={`${base}/configuracion`}>Configuración</Link>.</p>}

    <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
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
        {notice && <p role="status" className="rounded-lg border bg-card p-3 text-sm">En la tienda, este botón abre el checkout con el precio de la oferta.</p>}
        {shown
          ? <CustomPreview key={mode} mode={mode} title="Vista previa de la landing custom" html={shown} language={data.store.language}
              price={data.price} compareAtPrice={data.compareAtPrice} currency={data.store.currency}
              onCheckout={() => { setNotice(true); setTimeout(() => setNotice(false), 3000); }} />
          : <div className="rounded-xl border border-dashed bg-card px-6 py-12 text-center text-sm text-muted-foreground">Subí o pegá el HTML para ver cómo queda con los precios de la tienda.</div>}
      </section>
    </div>
  </div>;
}
